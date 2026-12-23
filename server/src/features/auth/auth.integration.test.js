import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { startAuthHarness } from "./tests/authHarness.js";

const password = "Cedar#River27";
const device = "qa-device-original";
const otherDevice = "qa-device-second";
const account = (role, email) => ({ role, fullName: "Ayesha Khan", companyName: role === "admin" ? undefined : "A&K Services", email, password, ...(role === "admin" && { adminInviteCode: "QA-invite-only" }) });

let nextClient = 1;
function client(base) {
  const cookies = new Map();
  const ip = `192.0.2.${nextClient++}`;
  return {
    cookies,
    async request(endpoint, { method = "GET", body, cookie, bearer } = {}) {
      const response = await fetch(`${base}/api${endpoint}`, {
        method,
        headers: {
          "X-Forwarded-For": ip,
          ...(body && { "Content-Type": "application/json" }),
          Cookie: cookie ?? [...cookies].map(([key, value]) => `${key}=${value}`).join("; "),
          ...(bearer && { Authorization: `Bearer ${bearer}` }),
        },
        ...(body && { body: JSON.stringify(body) }),
      });
      const setCookies = response.headers.getSetCookie();
      for (const header of setCookies) {
        const [pair] = header.split(";");
        const separator = pair.indexOf("=");
        const key = pair.slice(0, separator);
        const value = pair.slice(separator + 1);
        if (value) cookies.set(key, value); else cookies.delete(key);
      }
      return { status: response.status, json: await response.json(), setCookies };
    },
    post(endpoint, body = {}) { return this.request(endpoint, { method: "POST", body }); },
  };
}

test("Authentication HTTP and MongoDB integration", { skip: process.env.AUTH_TEST_MONGO !== "1" }, async (t) => {
  const harness = await startAuthHarness();
  t.after(harness.close);
  const { url, User, Otp, OTP_PURPOSES, RevokedSession } = harness;
  const actors = {};

  for (const role of ["business", "service_provider", "admin"]) {
    await t.test(`${role}: signup, ownership verification, actual user data and role access`, async () => {
      const browser = client(url);
      const email = `${role}@example.test`;
      const created = await browser.post("/auth/register", account(role, email));
      assert.equal(created.status, 201);
      assert.equal(created.json.data.user.role, role);
      assert.equal(created.json.data.user.isEmailVerified, false);
      assert.equal(created.json.data.user.password, undefined);
      assert.ok(created.setCookies.some((value) => value.startsWith("gtm_token=") && value.includes("HttpOnly")));
      const stored = await User.findOne({ email }).select("+password");
      assert.notEqual(stored.password, password);
      assert.equal(await stored.comparePassword(password), true);
      assert.equal((await browser.request("/users/me")).status, 403);
      assert.equal((await browser.request("/auth/me")).json.data.user.email, email);
      const code = harness.latestCode(email);
      const otp = await Otp.findOne({ email, purpose: OTP_PURPOSES.VERIFY_EMAIL }).select("+codeHash");
      assert.notEqual(otp.codeHash, code);
      assert.equal((await browser.post("/auth/verify-email", { email: "other@example.test", code })).status, 400);
      assert.equal((await browser.post("/auth/verify-email", { email, code, deviceId: device })).status, 200);
      const me = await browser.request("/auth/me");
      assert.equal(me.json.data.user.isEmailVerified, true);
      assert.equal((await browser.request("/users/me")).status, 200);
      assert.equal((await browser.request("/users")).status, role === "admin" ? 200 : 403);
      if (role !== "service_provider") assert.equal((await browser.request("/service-listings")).status, 403);
      if (role !== "business") assert.equal((await browser.request("/campaigns")).status, 403);
      actors[role] = { browser, email, userId: me.json.data.user.id };
    });
  }

  await t.test("server rejects malformed inputs, duplicate registration and invalid admin invite", async () => {
    const browser = client(url);
    const invalid = await browser.post("/auth/register", { ...account("business", "bad"), fullName: "123???", companyName: "123", password: "abcdefgh" });
    assert.equal(invalid.status, 400);
    for (const field of ["email", "fullName", "companyName", "password"]) assert.ok(invalid.json.errors[field]);
    assert.equal((await browser.post("/auth/register", account("business", actors.business.email.toUpperCase()))).status, 409);
    assert.equal((await browser.post("/auth/register", { ...account("admin", "invalid-admin@example.test"), adminInviteCode: "wrong" })).status, 403);
    assert.equal(await User.countDocuments({ email: "invalid-admin@example.test" }), 0);
    assert.equal((await browser.post("/auth/login", { email: actors.business.email, password: "wrong" })).status, 401);
  });

  await t.test("concurrent duplicate signup creates one account and one email", async () => {
    const email = "duplicate-race@example.test";
    const results = await Promise.all([client(url).post("/auth/register", account("business", email)),
      client(url).post("/auth/register", account("business", email))]);
    assert.deepEqual(results.map(({ status }) => status).sort(), [201, 409]);
    assert.equal(await User.countDocuments({ email }), 1);
    assert.equal(harness.messages.filter((item) => item.to === email).length, 1);
  });

  await t.test("new-device OTP requires password-verified challenge, supports reload and prevents replay", async () => {
    const browser = client(url);
    const { email } = actors.business;
    assert.equal((await browser.post("/auth/resend-login-code", { email })).status, 401);
    const sent = await browser.post("/auth/login", { email, password, deviceId: otherDevice, remember: false });
    assert.equal(sent.status, 200);
    assert.equal(sent.json.data.requiresVerification, true);
    assert.equal(browser.cookies.has("gtm_token"), false);
    let challenge = browser.cookies.get("gtm_login_challenge");
    let code = harness.latestCode(email);
    assert.equal((await client(url).post("/auth/verify-login", { email, code, deviceId: otherDevice })).status, 401);
    assert.equal((await client(url).request("/auth/me", { bearer: challenge })).status, 401);
    const status = await browser.request("/auth/login-verification-status");
    assert.equal(status.json.data.email, email);
    assert.ok(status.json.data.resendAfterSeconds > 0);
    assert.equal((await browser.post("/auth/resend-login-code", { email })).status, 429);
    await Otp.updateOne({ email, purpose: OTP_PURPOSES.LOGIN_VERIFY }, { $set: { lastSentAt: new Date(Date.now() - 61000) } });
    const resent = await browser.post("/auth/resend-login-code", { email });
    assert.equal(resent.status, 200);
    assert.ok(resent.json.data.hasActiveCode);
    assert.notEqual(browser.cookies.get("gtm_login_challenge"), challenge);
    assert.equal((await client(url).request("/auth/login-verification-status", { cookie: `gtm_login_challenge=${challenge}` })).status, 401);
    challenge = browser.cookies.get("gtm_login_challenge");
    code = harness.latestCode(email);
    assert.equal((await browser.post("/auth/verify-login", { email, code, deviceId: device })).status, 401);
    const complete = await browser.post("/auth/verify-login", { email, code, deviceId: otherDevice });
    assert.equal(complete.status, 200);
    assert.ok(complete.setCookies.some((value) => value.startsWith("gtm_token=") && !value.includes("Max-Age=")));
    assert.equal(browser.cookies.has("gtm_login_challenge"), false);
    assert.equal((await client(url).request("/auth/verify-login", { method: "POST", cookie: `gtm_login_challenge=${challenge}`, body: { email, code, deviceId: otherDevice } })).status, 401);
    const trusted = await browser.post("/auth/login", { email, password, deviceId: otherDevice, remember: true });
    assert.equal(trusted.status, 200);
    assert.ok(trusted.setCookies.some((value) => value.startsWith("gtm_token=") && value.includes("Max-Age=")));
    actors.business.second = browser;
  });

  await t.test("logout revokes only the current token, leaves another valid device session, and rejects expired JWT", async () => {
    const { browser, second, userId } = actors.business;
    const token = second.cookies.get("gtm_token");
    actors.business.revoked = token;
    assert.equal((await second.post("/auth/logout")).status, 200);
    assert.equal(second.cookies.has("gtm_token"), false);
    assert.equal((await second.request("/auth/me", { bearer: token })).status, 401);
    assert.equal((await browser.request("/auth/me")).status, 200);
    const { tokenHash } = await import("../../utils/generateToken.js");
    assert.ok(await RevokedSession.exists({ tokenHash: tokenHash(token) }));
    const { env } = await import("../../config/env.js");
    const { default: jwt } = await import("jsonwebtoken");
    const expired = jwt.sign({ sub: userId }, env.jwtSecret, { expiresIn: -1 });
    assert.equal((await client(url).request("/auth/me", { bearer: expired })).status, 401);
  });

  await t.test("a fresh API process restores valid sessions and remembers revoked tokens", async () => {
    const serverDir = fileURLToPath(new URL("../../../", import.meta.url));
    const child = spawn(process.execPath, ["--input-type=module", "-e", `
      import mongoose from 'mongoose';
      import app from './src/app.js';
      await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 4000 });
      const server = app.listen(0, '127.0.0.1', () => console.log('AUTH_QA_READY ' + server.address().port));
    `], { cwd: serverDir, env: process.env, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    const exited = once(child, "exit");
    try {
      const port = await new Promise((resolve, reject) => {
        let output = "";
        const timeout = setTimeout(() => reject(new Error("Cold API process did not start.")), 15000);
        child.stdout.on("data", (chunk) => {
          output += chunk.toString();
          const match = output.match(/AUTH_QA_READY (\d+)/);
          if (match) { clearTimeout(timeout); resolve(Number(match[1])); }
        });
        child.once("error", (error) => { clearTimeout(timeout); reject(error); });
        child.once("exit", () => { clearTimeout(timeout); reject(new Error("Cold API process exited before completing the test.")); });
      });
      const restarted = client(`http://127.0.0.1:${port}`);
      const active = actors.business.browser.cookies.get("gtm_token");
      assert.equal((await restarted.request("/auth/me", { bearer: active })).status, 200);
      assert.equal((await restarted.request("/auth/me", { bearer: actors.business.revoked })).status, 401);

      // Accounts from before authVersion and typed JWT tokens must still be able to log in.
      await User.updateOne({ _id: actors.admin.userId }, { $unset: { authVersion: "" } });
      const { env } = await import("../../config/env.js");
      const { default: jwt } = await import("jsonwebtoken");
      const legacy = jwt.sign({ sub: actors.admin.userId }, env.jwtSecret, { expiresIn: "1h" });
      assert.equal((await restarted.request("/auth/me", { bearer: legacy })).status, 200);
    } finally {
      if (child.exitCode === null) child.kill();
      await exited;
    }
  });

  await t.test("OTP concurrent issuance and consumption, lockout and expiry", async () => {
    const { issueOtp, verifyOtp } = await import("./otp.service.js");
    const email = "concurrent@example.test";
    const purpose = OTP_PURPOSES.RESET_PASSWORD;
    const attempts = await Promise.allSettled([issueOtp(email, purpose), issueOtp(email, purpose), issueOtp(email, purpose)]);
    assert.equal(attempts.filter((item) => item.status === "fulfilled").length, 1);
    assert.ok(attempts.filter((item) => item.status === "rejected").every((item) => item.reason.statusCode === 429));
    assert.equal(harness.messages.filter((item) => item.to === email).length, 1);
    const code = harness.latestCode(email);
    const verification = await Promise.allSettled([verifyOtp(email, purpose, code), verifyOtp(email, purpose, code)]);
    assert.equal(verification.filter((item) => item.status === "fulfilled").length, 1);
    assert.equal(await Otp.countDocuments({ email, purpose }), 0);
    await issueOtp(email, purpose);
    const valid = harness.latestCode(email);
    const wrong = valid === "000000" ? "111111" : "000000";
    await Promise.allSettled(Array.from({ length: 8 }, () => verifyOtp(email, purpose, wrong)));
    assert.equal((await Otp.findOne({ email, purpose })).attempts, 5);
    await assert.rejects(verifyOtp(email, purpose, valid), { statusCode: 429 });
    await assert.rejects(issueOtp(email, purpose), { statusCode: 429 });
    await Otp.updateOne({ email, purpose }, { $set: { lastSentAt: new Date(Date.now() - 61000) } });
    await issueOtp(email, purpose);
    await Otp.updateOne({ email, purpose }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    await assert.rejects(verifyOtp(email, purpose, harness.latestCode(email)), { statusCode: 400 });
  });

  await t.test("password reset consumes OTP, invalidates previously issued sessions, and clears trusted devices", async () => {
    const { email, browser } = actors.service_provider;
    const before = browser.cookies.get("gtm_token");
    const reset = client(url);
    const unknown = await reset.post("/auth/forgot-password", { email: "unknown@example.test" });
    const known = await reset.post("/auth/forgot-password", { email });
    assert.deepEqual(unknown.json, known.json);
    const code = harness.latestCode(email);
    assert.equal((await reset.post("/auth/reset-password", { email, code, newPassword: "weak" })).status, 400);
    const newPassword = "Other#Password42";
    assert.equal((await reset.post("/auth/reset-password", { email, code, newPassword })).status, 200);
    assert.equal((await reset.post("/auth/reset-password", { email, code, newPassword })).status, 400);
    assert.equal((await client(url).request("/auth/me", { bearer: before })).status, 401);
    assert.equal((await reset.post("/auth/login", { email, password, deviceId: device })).status, 401);
    const changed = await User.findOne({ email }).select("+password +trustedDevices");
    assert.equal(changed.authVersion, 1);
    assert.equal(changed.trustedDevices.length, 0);
    assert.equal(await changed.comparePassword(newPassword), true);
    assert.equal((await reset.post("/auth/login", { email, password: newPassword, deviceId: device })).json.data.requiresVerification, true);
  });

  await t.test("email correction, SMTP outage recovery and inactive account access", async () => {
    const browser = client(url);
    const email = "typo@example.test";
    harness.setMailDown(true);
    const created = await browser.post("/auth/register", account("business", email));
    assert.equal(created.status, 201);
    assert.equal(created.json.data.verificationEmailSent, false);
    assert.equal((await browser.request("/auth/verification-status")).json.data.hasActiveCode, false);
    harness.setMailDown(false);
    assert.equal((await browser.post("/auth/resend-verification")).status, 200);
    const oldCode = harness.latestCode(email);
    assert.equal((await browser.request("/auth/verification-email", { method: "PATCH", body: { email: actors.admin.email } })).status, 409);
    const corrected = "corrected@example.test";
    assert.equal((await browser.request("/auth/verification-email", { method: "PATCH", body: { email: corrected } })).status, 200);
    assert.equal((await browser.post("/auth/verify-email", { email, code: oldCode })).status, 400);
    assert.equal((await browser.post("/auth/verify-email", { email: corrected, code: harness.latestCode(corrected), deviceId: device })).status, 200);
    assert.equal((await browser.request("/auth/verification-email", { method: "PATCH", body: { email } })).status, 400);
    await User.updateOne({ email: corrected }, { $set: { isActive: false } });
    assert.equal((await browser.request("/auth/me")).status, 401);
    assert.equal((await browser.post("/auth/login", { email: corrected, password })).status, 403);
  });

  await t.test("authentication rate limit rejects excessive attempts", async () => {
    const browser = client(url);
    for (let attempt = 0; attempt < 20; attempt++) {
      assert.equal((await browser.post("/auth/login", { email: "ratelimit@example.test", password: "wrong" })).status, 401);
    }
    assert.equal((await browser.post("/auth/login", { email: "ratelimit@example.test", password: "wrong" })).status, 429);
  });
});

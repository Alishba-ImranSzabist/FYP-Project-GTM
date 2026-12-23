import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { startAuthHarness } from "./authHarness.js";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.AUTH_QA_PLAYWRIGHT || "playwright");
const harness = await startAuthHarness({ serveClient: true });
let browser;
let clientNumber = 100;
const password = "Cedar#River27";
const errors = [];

async function newClient(width = 1366) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, extraHTTPHeaders: { "X-Forwarded-For": `192.0.2.${clientNumber++}` } });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  return { context, page };
}

const emailInput = (page) => page.locator('input[name="email"]');
const passwordInput = (page) => page.locator('input[name="password"]');
const otpInput = (page) => page.getByLabel("Verification code");

async function pasteCode(page, code) {
  await otpInput(page).evaluate((element, value) => {
    const data = new DataTransfer();
    data.setData("text/plain", `${value.slice(0, 3)} ${value.slice(3)}`);
    element.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, clipboardData: data, cancelable: true }));
  }, code);
  assert.equal(await otpInput(page).inputValue(), code);
}

try {
  browser = await chromium.launch({ headless: true, ...(process.env.AUTH_QA_CHROME && { executablePath: process.env.AUTH_QA_CHROME }) });
  for (const [role, title] of [["business", "Business"], ["service_provider", "Service Provider"], ["admin", "Admin"]]) {
    const email = `${role}-browser@example.test`;
    const messagesBefore = harness.messages.length;
    const usersBefore = await harness.User.countDocuments();
    const { context, page } = await newClient(role === "service_provider" ? 390 : 1366);
    await page.goto(`${harness.url}/signup${role === "admin" ? "?admin=1" : ""}`);
    const card = page.locator(".role-card").filter({ has: page.getByText(title, { exact: true }) });
    await card.click();
    const fullName = page.locator('input[name="fullName"]');
    const company = page.locator('input[name="companyName"]');
    const invite = page.locator('input[name="adminInviteCode"]');
    await fullName.fill("123???");
    if (role !== "admin") await company.fill("1234");
    await emailInput(page).fill("bad..mail@example.com");
    await passwordInput(page).fill("invalid");
    await page.getByRole("button", { name: "Create workspace" }).click();
    assert.equal(await fullName.getAttribute("aria-invalid"), "true");
    assert.equal(await emailInput(page).getAttribute("aria-invalid"), "true");
    assert.equal(await passwordInput(page).getAttribute("aria-invalid"), "true");
    assert.equal(harness.messages.length, messagesBefore);
    assert.equal(await harness.User.countDocuments(), usersBefore);
    await fullName.fill("Ayesha Khan");
    if (role !== "admin") await company.fill("QA Services");
    await emailInput(page).fill(email);
    await passwordInput(page).fill(password);
    if (role === "admin") await invite.fill("QA-invite-only");
    await page.goBack();
    await card.waitFor();
    await page.goForward();
    await fullName.waitFor();
    await page.reload();
    await fullName.waitFor();
    assert.equal(new URL(page.url()).searchParams.get("role"), role);
    assert.equal(await fullName.inputValue(), "Ayesha Khan");
    assert.equal(await emailInput(page).inputValue(), email);
    assert.equal(await passwordInput(page).inputValue(), "");
    if (role === "admin") assert.equal(await invite.inputValue(), "");
    await passwordInput(page).fill(password);
    if (role === "admin") await invite.fill("QA-invite-only");
    await page.getByRole("button", { name: "Create workspace" }).click();
    await page.waitForURL("**/verify-email");
    await page.getByRole("heading", { name: "Check your inbox" }).waitFor();
    await page.reload();
    await page.getByRole("heading", { name: "Check your inbox" }).waitFor();
    await page.goto(`${harness.url}/dashboard?qa=${role}`);
    await page.waitForURL("**/verify-email");
    await pasteCode(page, harness.latestCode(email));
    await page.getByRole("button", { name: "Verify email" }).click();
    await page.waitForURL((url) => url.pathname === "/dashboard" && url.searchParams.get("qa") === role);
    await page.locator(".gtmd h1").waitFor();
    let outage = true;
    await page.route("**/api/auth/me", (route) => outage
      ? route.fulfill({ status: 503, json: { message: "API restarting" } }) : route.continue());
    await page.reload();
    await page.getByRole("button", { name: "Retry session" }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("qa"), role);
    outage = false;
    await page.getByRole("button", { name: "Retry session" }).click();
    await page.locator(".gtmd h1").waitFor();
    assert.equal(new URL(page.url()).searchParams.get("qa"), role);
    const logout = page.locator('.pnl__top button[aria-label="Log out"]');
    await page.route("**/api/auth/logout", (route) => route.fulfill({ status: 503, json: { message: "Temporary logout error" } }));
    await logout.click();
    await page.getByText("Temporary logout error", { exact: true }).waitFor();
    assert.equal(new URL(page.url()).pathname, "/dashboard");
    await page.unroute("**/api/auth/logout");
    await logout.click();
    await page.waitForURL((url) => url.pathname === "/");
    assert.ok(!(await context.cookies()).some((cookie) => cookie.name === "gtm_token"));
    await context.close();

    const second = await newClient();
    const loginPage = second.page;
    await loginPage.goto(`${harness.url}/dashboard?qa=${role}#review`);
    await loginPage.waitForURL("**/login");
    await emailInput(loginPage).fill(email);
    await passwordInput(loginPage).fill("wrong-password");
    await loginPage.getByRole("button", { name: "Log in to workspace" }).click();
    await loginPage.getByText("Incorrect email or password.", { exact: true }).waitFor();
    await loginPage.reload();
    await emailInput(loginPage).waitFor();
    assert.equal(await emailInput(loginPage).inputValue(), email);
    assert.equal(await passwordInput(loginPage).inputValue(), "");
    await passwordInput(loginPage).fill(password);
    if (role === "admin") await loginPage.getByLabel("Remember me").check();
    await loginPage.getByRole("button", { name: "Log in to workspace" }).click();
    await loginPage.waitForURL("**/verify-login");
    await otpInput(loginPage).waitFor();
    const messageCount = harness.messages.length;
    await loginPage.reload();
    await otpInput(loginPage).waitFor();
    assert.equal(harness.messages.length, messageCount);
    assert.equal(await loginPage.getByRole("button", { name: /Resend in/ }).isDisabled(), true);
    await pasteCode(loginPage, harness.latestCode(email));
    await loginPage.getByRole("button", { name: "Confirm & log in" }).click();
    await loginPage.waitForURL((url) => url.pathname === "/dashboard" && url.searchParams.get("qa") === role && url.hash === "#review");
    const sessionCookie = (await second.context.cookies()).find((cookie) => cookie.name === "gtm_token");
    assert.ok(sessionCookie.httpOnly);
    assert.equal(sessionCookie.expires > 0, role === "admin");
    await loginPage.reload();
    await loginPage.locator(".gtmd h1").waitFor();
    assert.equal(new URL(loginPage.url()).searchParams.get("qa"), role);
    await second.context.close();
    console.log(`AUTH_BROWSER_OK ${role}: inputs, signup draft, verification, recovery, logout retry, new-device OTP, original URL and cookie`);
  }

  const reset = await newClient();
  const resetEmail = "business-browser@example.test";
  await reset.page.goto(`${harness.url}/forgot-password`);
  await emailInput(reset.page).fill(resetEmail);
  await reset.page.getByRole("button", { name: "Send me a code" }).click();
  await reset.page.waitForURL("**/reset-password");
  await reset.page.reload();
  await reset.page.getByRole("heading", { name: "Choose a new password" }).waitFor();
  await reset.page.getByText(resetEmail, { exact: true }).waitFor();
  await pasteCode(reset.page, harness.latestCode(resetEmail));
  await reset.page.locator('input[name="newPassword"]').fill("New#Password42");
  await reset.page.locator('input[name="confirmPassword"]').fill("Mismatch#42");
  await reset.page.getByRole("button", { name: "Set new password" }).click();
  await reset.page.getByText("Passwords don't match.", { exact: true }).waitFor();
  await reset.page.locator('input[name="confirmPassword"]').fill("New#Password42");
  await reset.page.getByRole("button", { name: "Set new password" }).click();
  await reset.page.waitForURL("**/login");
  const changedUser = await harness.User.findOne({ email: resetEmail }).select("+password");
  assert.equal(await changedUser.comparePassword("New#Password42"), true);
  await reset.context.close();
  console.log("AUTH_BROWSER_OK password reset refresh, matching-password validation and database change");

  const correction = await newClient();
  await correction.page.goto(`${harness.url}/signup?role=business`);
  await correction.page.locator('input[name="fullName"]').fill("QA Correction");
  await correction.page.locator('input[name="companyName"]').fill("QA Company");
  await emailInput(correction.page).fill("correction-old@example.test");
  await passwordInput(correction.page).fill(password);
  harness.setMailDown(true);
  await correction.page.getByRole("button", { name: "Create workspace" }).click();
  await correction.page.waitForURL("**/verify-email");
  await correction.page.getByText("No active code yet. Choose Resend code to request one.", { exact: true }).waitFor();
  harness.setMailDown(false);
  await correction.page.getByRole("button", { name: "Resend code", exact: true }).click();
  await correction.page.getByText("A new code was sent. Check your inbox and spam folder.", { exact: true }).waitFor();
  await correction.page.getByRole("link", { name: "Use a different email" }).click();
  await emailInput(correction.page).fill("correction-new@example.test");
  await correction.page.reload();
  await emailInput(correction.page).waitFor();
  assert.equal(await emailInput(correction.page).inputValue(), "correction-new@example.test");
  await correction.page.getByRole("button", { name: "Save email and send code" }).click();
  await correction.page.waitForURL("**/verify-email");
  await correction.page.getByText("correction-new@example.test", { exact: true }).waitFor();
  assert.equal(await harness.User.countDocuments({ email: "correction-new@example.test" }), 1);
  await correction.context.close();
  console.log("AUTH_BROWSER_OK email correction draft and real database update");
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await harness.close();
}

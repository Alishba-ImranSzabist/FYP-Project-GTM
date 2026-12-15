import assert from "node:assert/strict";
import { after, afterEach, mock, test } from "node:test";

process.env.MONGO_URI ||= "mongodb://127.0.0.1/qualification-test";
process.env.JWT_SECRET ||= "qualification-test-secret";
process.env.APIFY_TOKEN = "qualification-test-token";
process.env.APIFY_EMAIL_VERIFIER_ACTOR_ID = "rMMUYawDy2g1tELh2";
process.env.APIFY_WHATSAPP_VALIDATOR_ACTOR_ID = "njRI9qaTzWS5kwzeh";

const { verifyLeadContacts } = await import("./contactVerification.service.js");
const { LeadContactVerificationCache } = await import("./leadQualification.models.js");
const { env } = await import("../../config/env.js");

const configuredFallbackActors = {
  whatsappFallbackActorId: env.contactVerification.whatsappFallbackActorId,
  emailFallbackActorId: env.contactVerification.emailFallbackActorId,
};
Object.assign(env.contactVerification, { whatsappFallbackActorId: "", emailFallbackActorId: "" });
after(() => Object.assign(env.contactVerification, configuredFallbackActors));
afterEach(() => mock.restoreAll());

function mockProviders(emailResult, whatsappResult) {
  mock.method(LeadContactVerificationCache, "findOne", () => ({ lean: async () => null }));
  const cache = mock.method(LeadContactVerificationCache, "findOneAndUpdate", async () => {});
  const requests = mock.method(globalThis, "fetch", async (url, options) => {
    const input = JSON.parse(options.body);
    if (url.pathname.includes("/rMMUYawDy2g1tELh2/")) {
      return Response.json([{ email: input.emails[0], ...emailResult }]);
    }
    assert.match(url.pathname, /\/njRI9qaTzWS5kwzeh\//);
    return Response.json([{ normalized: input.numbers[0], ...whatsappResult }]);
  });
  return { cache, requests };
}

test("Business checks saved emails and normalizes equivalent Pakistan mobile formats once", async () => {
  const { requests } = mockProviders({ result: "ok" }, { status: "ok", registered: true });
  const lead = { location: "Lahore, Pakistan", phones: [
    { number: "0300 555 0101", source: "Public listing" },
    { number: "923005550101", source: "Apollo" },
    { number: "+92 300 555 0101", source: "FullEnrich" },
  ] };
  const checks = await verifyLeadContacts("business-test", "Business", { apollo: { email: " Owner@Example.com " } }, lead);
  assert.deepEqual(requests.mock.calls.map(({ arguments: [, options] }) => JSON.parse(options.body)), [
    { emails: ["owner@example.com"] }, { numbers: ["+923005550101"] },
  ]);
  assert.equal(checks.emails[0].status, "valid");
  assert.equal(checks.emails[0].provider, "Mu0i Email Verifier");
  assert.deepEqual(lead.phones.map(({ whatsappStatus }) => whatsappStatus), Array(3).fill("registered"));
});

test("Service preserves an international number and records catch-all separately from a completed negative WhatsApp check", async () => {
  const { requests } = mockProviders({ result: "catch_all" }, { status: "ok", registered: false });
  const lead = { location: "Islamabad, Pakistan", phones: [{ number: "+44 7700 900123", source: "Website" }] };
  const checks = await verifyLeadContacts("service-test", "Service", { sourceDetails: { email: "sales@example.com" } }, lead);
  assert.deepEqual(requests.mock.calls.map(({ arguments: [, options] }) => JSON.parse(options.body)), [
    { emails: ["sales@example.com"] }, { numbers: ["+447700900123"] },
  ]);
  assert.equal(checks.emails[0].status, "accept_all");
  assert.equal(lead.phones[0].whatsappStatus, "not_registered");
});

test("An unconfirmed mailbox stays unconfirmed and an unresolved WhatsApp check stays unknown", async () => {
  const { cache, requests } = mockProviders({ result: "ok", subresult: "mailbox_unconfirmed" }, { status: "unresolved", registered: null });
  const lead = { location: "", phones: [{ number: "00923005550102" }, { number: "5550102" }] };
  const checks = await verifyLeadContacts("unconfirmed-test", "Service", { contact: { email: "owner@example.com" } }, lead);
  assert.equal(checks.emails[0].status, "mailbox_unconfirmed");
  assert.deepEqual(lead.phones.map(({ whatsappStatus }) => whatsappStatus), ["unknown", "skipped_missing_country_code"]);
  assert.equal(requests.mock.callCount(), 2);
  assert.equal(cache.mock.callCount(), 1);
});

test("Email fallback runs only for an inconclusive verdict and keeps a catch-all mailbox unconfirmed", async (t) => {
  const configured = env.contactVerification.emailFallbackActorId;
  env.contactVerification.emailFallbackActorId = "mock-bounceverify";
  t.after(() => { env.contactVerification.emailFallbackActorId = configured; });
  mock.method(LeadContactVerificationCache, "findOne", () => ({ lean: async () => null }));
  mock.method(LeadContactVerificationCache, "findOneAndUpdate", async () => {});
  const calls = [];
  mock.method(globalThis, "fetch", async (url, options) => {
    const [email] = JSON.parse(options.body).emails;
    const actor = url.pathname.split("/")[3];
    calls.push([actor, email]);
    if (actor === "mock-bounceverify") {
      return Response.json([{ email, status: "valid", smtp_valid: true, is_catch_all: email.startsWith("risky") }]);
    }
    return Response.json([{ email, result: "ok", ...(email.startsWith("verified") ? {} : { subresult: "mailbox_unconfirmed" }) }]);
  });

  const read = (email) => verifyLeadContacts("fallback-test", "Business", { apollo: { email } }, {});
  const [valid, risky, verified] = await Promise.all([read("deliverable@example.com"), read("risky@example.com"), read("verified@example.com")]);
  assert.equal(valid.emails[0].status, "valid");
  assert.equal(valid.emails[0].provider, "BounceVerify Email Verifier");
  assert.equal(risky.emails[0].status, "accept_all");
  assert.equal(verified.emails[0].provider, "Mu0i Email Verifier");
  assert.equal(calls.filter(([actor]) => actor === "mock-bounceverify").length, 2);
});

test("serializes simultaneous verification checks, retries a capacity rejection and preserves a WhatsApp reason", async () => {
  mock.method(LeadContactVerificationCache, "findOne", () => ({ lean: async () => null }));
  mock.method(LeadContactVerificationCache, "findOneAndUpdate", async () => {});
  let active = 0;
  let peak = 0;
  let starts = 0;
  mock.method(globalThis, "fetch", async (_url, options) => {
    peak = Math.max(peak, ++active);
    const attempt = ++starts;
    const { emails, numbers } = JSON.parse(options.body);
    await new Promise((resolve) => setImmediate(resolve));
    active -= 1;
    if (attempt === 1) return Response.json({ error: { type: "concurrent-runs-limit-exceeded" } }, { status: 402 });
    if (emails) return Response.json([{ email: emails[0], result: "ok" }]);
    return Response.json([{ number: "0300 555 0103", normalized: "+92 300 555 0103", status: "unchecked", reason: "Upstream service is busy." }]);
  });

  const [email, phone] = await Promise.all([
    verifyLeadContacts("capacity-test", "Business", { apollo: { email: "owner@example.com" } }, {}),
    verifyLeadContacts("capacity-test", "Service", {}, { phones: [{ number: "0300 555 0103" }] }),
  ]);
  assert.equal(peak, 1);
  assert.equal(starts, 3);
  assert.equal(email.emails[0].status, "valid");
  assert.equal(phone.phones[0].status, "unknown");
  assert.equal(phone.phones[0].reason, "Upstream service is busy.");
});

test("Vero checks only inconclusive WhatsApp numbers and requires a matching boolean result", async (t) => {
  const configured = env.contactVerification.whatsappFallbackActorId;
  env.contactVerification.whatsappFallbackActorId = "mock-vero";
  t.after(() => { env.contactVerification.whatsappFallbackActorId = configured; });
  mock.method(LeadContactVerificationCache, "findOne", () => ({ lean: async () => null }));
  const cache = mock.method(LeadContactVerificationCache, "findOneAndUpdate", async () => {});
  const fallbackInputs = [];
  mock.method(globalThis, "fetch", async (url, options) => {
    const { numbers: [normalized] } = JSON.parse(options.body);
    if (!url.pathname.includes("/mock-vero/")) {
      if (normalized.endsWith("103")) return Response.json({ error: { message: "Actor failed" } }, { status: 502 });
      return Response.json([normalized.endsWith("101")
        ? { normalized, status: "ok", registered: false }
        : { normalized, status: "unchecked", reason: "BUSY" }]);
    }
    fallbackInputs.push(normalized);
    const number = normalized.slice(1);
    if (number.endsWith("104")) return Response.json([{ number, hasWhatsApp: null }]);
    if (number.endsWith("105")) return Response.json([{ number: "923005550106", hasWhatsApp: true }]);
    return Response.json([{ number, hasWhatsApp: number.endsWith("102") }]);
  });

  const lead = { phones: [101, 102, 103, 104, 105].map((suffix) => ({ number: `+92 300 555 0${suffix}` })) };
  const { phones } = await verifyLeadContacts("whatsapp-fallback-test", "Business", {}, lead);
  assert.deepEqual(fallbackInputs, ["+923005550102", "+923005550103", "+923005550104", "+923005550105"]);
  assert.deepEqual(phones.map(({ status }) => status), ["not_registered", "registered", "not_registered", "unknown", "unknown"]);
  assert.equal(lead.phones[1].whatsappProvider, "Vero API WhatsApp Number Checker");
  assert.equal(lead.phones[0].whatsappProvider, "First Penguin WhatsApp Checker");
  assert.equal(cache.mock.callCount(), 3);
});

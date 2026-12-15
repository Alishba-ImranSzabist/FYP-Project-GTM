import { createHmac } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { env } from "../../config/env.js";
import { LeadContactVerificationCache } from "./leadQualification.models.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const WHATSAPP_CACHE_DAYS = 7;
const EMAIL_CACHE_DAYS = 30;
const inFlightChecks = new Map();
let verificationQueue = Promise.resolve();
let capacityCooldownUntil = 0;

function actorCheck(actorId, input) {
  const pending = verificationQueue.then(async () => {
    if (Date.now() < capacityCooldownUntil) return { capacity: true };
    const url = new URL(`https://api.apify.com/v2/acts/${encodeURIComponent(actorId)}/run-sync-get-dataset-items`);
    url.searchParams.set("timeout", String(Math.min(env.apify.actorTimeoutSeconds, 120)));
    url.searchParams.set("memory", "1024");
    url.searchParams.set("maxTotalChargeUsd", "1");
    for (let attempt = 0; ; attempt += 1) {
      const response = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${env.apify.token}`, "Content-Type": "application/json" },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(125000),
        redirect: "error",
      });
      const body = await response.json().catch(() => null);
      const capacity = !response.ok && (["concurrent-runs-limit-exceeded", "actor-memory-limit-exceeded"].includes(body?.error?.type) ||
        /concurrent actor runs/i.test(body?.error?.message ?? ""));
      if (!capacity) return { response, body, capacity };
      if (attempt === 2) {
        capacityCooldownUntil = Date.now() + 15_000;
        return { capacity: true };
      }
      await delay(5000 * 2 ** attempt);
    }
  });
  verificationQueue = pending.catch(() => {});
  return pending;
}

const capacityReason = "Apify had no free Actor slot after retrying. Try again once active runs finish.";
const unknown = (reason) => ({ status: "unknown", reason, cached: false });

async function singleFlight(key, worker) {
  if (inFlightChecks.has(key)) return inFlightChecks.get(key);
  const pending = Promise.resolve().then(worker);
  inFlightChecks.set(key, pending);
  try { return await pending; } finally { inFlightChecks.delete(key); }
}

function hashContact(kind, value) {
  return createHmac("sha256", env.jwtSecret).update(`${kind}:${value}`).digest("hex");
}

function normalizeEmail(value) {
  const email = String(value || "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "";
}

export function emailContactKey(value) {
  const normalized = normalizeEmail(value);
  return normalized ? hashContact("email", normalized) : "";
}

function countryCallingCode(location = "") {
  const text = String(location).toLowerCase();
  const countries = [
    ["pakistan", "92"], ["united arab emirates", "971"], ["uae", "971"], ["united states", "1"], ["usa", "1"],
    ["canada", "1"], ["united kingdom", "44"], ["uk", "44"], ["india", "91"], ["france", "33"],
    ["saudi arabia", "966"], ["australia", "61"], ["germany", "49"], ["turkey", "90"], ["bangladesh", "880"], ["singapore", "65"],
  ];
  return countries.find(([name]) => text.includes(name))?.[1] || "";
}

function normalizeInternationalPhone(value, location = "") {
  const raw = String(value || "").trim();
  if (!raw) return "";
  let digits = raw.replace(/\D/g, "");
  const callingCode = countryCallingCode(location);
  let international = raw.startsWith("+") ? `+${digits}` : raw.startsWith("00") ? `+${digits.slice(2)}` : "";
  // Pakistani mobile numbers are often scraped in local form (03xxxxxxxxx)
  // or with the country code but no plus sign (923xxxxxxxxx).
  if (!international && /^03\d{9}$/.test(digits)) international = `+92${digits.slice(1)}`;
  else if (!international && digits.startsWith("92") && digits.length >= 10) international = `+${digits}`;
  if (!international && callingCode) {
    if (digits.startsWith(callingCode) && digits.length > callingCode.length + 6) international = `+${digits}`;
    else international = `+${callingCode}${digits.replace(/^0+/, "")}`;
  }
  if (international.startsWith("+920")) {
    international = `+92${international.slice(4)}`;
  } else if (callingCode && international.startsWith(`+${callingCode}0`)) {
    international = `+${callingCode}${international.slice(callingCode.length + 2)}`;
  }
  return /^\+[1-9]\d{6,14}$/.test(international) ? international : "";
}

async function cachedResult(userId, provider, kind, normalized) {
  const cached = await LeadContactVerificationCache.findOne({ userId, provider, kind,
    valueHash: hashContact(kind, normalized), expiresAt: { $gt: new Date() } }).lean();
  return cached ? { status: cached.status, score: cached.score, checkedAt: cached.checkedAt, cached: true } : null;
}

async function storeResult(userId, provider, kind, normalized, result, cacheDays) {
  const checkedAt = result.checkedAt || new Date();
  const valueHash = hashContact(kind, normalized);
  const expiresAt = new Date(checkedAt.getTime() + cacheDays * DAY_MS);
  await LeadContactVerificationCache.findOneAndUpdate({ userId, provider, kind, valueHash }, {
    $set: { status: result.status, score: result.score ?? null, checkedAt, expiresAt },
    $setOnInsert: { userId, provider, kind, valueHash },
  }, { upsert: true, setDefaultsOnInsert: true });
  return { ...result, checkedAt, cached: false };
}

async function verifyWhatsAppWithActor(userId, normalized, { actorId, provider, fallback = false }, runState) {
  const input = { numbers: [normalized] };
  const accessErrors = runState.whatsappAccessErrors ??= new Map();
  if (accessErrors.has(actorId)) return accessErrors.get(actorId);
  try {
    const { response, body, capacity } = await actorCheck(actorId, input);
    if (capacity) return unknown(capacityReason);
    const item = Array.isArray(body) ? body.find((row) =>
      fallback ? typeof row?.number === "string" && row.number.replace(/\D/g, "") === normalized.slice(1)
        : normalizeInternationalPhone(row?.normalized || row?.number) === normalized) : null;
    const errorMessage = body?.error?.message || body?.message || item?.error;
    if ([401, 403, 404].includes(response.status) || /insufficient permissions/i.test(String(errorMessage || ""))) {
      const result = { status: "access_denied", reason: `Check the Actor ID and GTM Apify token's Read and Run permissions for ${provider}.`, cached: false };
      accessErrors.set(actorId, result);
      return result;
    }
    if (!response.ok) {
      return unknown(`${provider} returned HTTP ${response.status}.`);
    }
    const registered = fallback
      ? (!item?.error ? item?.hasWhatsApp : undefined)
      : (item?.status === "ok" && !item.error ? item.registered : undefined);
    if (typeof registered !== "boolean") {
      const detail = [item?.reason, item?.error].find((value) => typeof value === "string" && value.trim());
      return unknown(detail?.trim().slice(0, 300) || (item?.status
        ? `${provider} returned an inconclusive check (${String(item.status).slice(0, 60)}).`
        : `${provider} did not return a completed WhatsApp check for this number.`));
    }
    const checkedAt = new Date(item.checkedAt ?? Date.now());
    return storeResult(userId, provider, "whatsapp", normalized,
      { status: registered ? "registered" : "not_registered", provider, checkedAt: Number.isFinite(checkedAt.getTime()) ? checkedAt : new Date() }, WHATSAPP_CACHE_DAYS);
  } catch (error) {
    return { status: "unknown", reason: error?.name === "TimeoutError" ? "Apify WhatsApp check timed out." : "Apify WhatsApp check could not reach the actor.", cached: false };
  }
}

async function verifyWhatsApp(userId, normalized, runState) {
  const { whatsappActorId, whatsappFallbackActorId } = env.contactVerification;
  const primaryProvider = "First Penguin WhatsApp Checker";
  const fallbackProvider = "Vero API WhatsApp Number Checker";
  const fallbackEnabled = whatsappFallbackActorId && whatsappFallbackActorId !== whatsappActorId;
  const primaryCached = await cachedResult(userId, primaryProvider, "whatsapp", normalized);
  if (primaryCached) return { ...primaryCached, provider: primaryProvider };
  if (fallbackEnabled) {
    const fallbackCached = await cachedResult(userId, fallbackProvider, "whatsapp", normalized);
    if (fallbackCached) return { ...fallbackCached, provider: fallbackProvider };
  }
  if (!env.apify.token) return { status: "not_configured", reason: "Apify API token is missing on the server.", cached: false };

  const primary = await verifyWhatsAppWithActor(userId, normalized, { actorId: whatsappActorId, provider: primaryProvider }, runState);
  if (!fallbackEnabled || primary.reason === capacityReason || !["unknown", "access_denied"].includes(primary.status)) return primary;
  const backup = await verifyWhatsAppWithActor(userId, normalized, {
    actorId: whatsappFallbackActorId, provider: fallbackProvider, fallback: true,
  }, runState);
  if (["registered", "not_registered"].includes(backup.status)) return backup;
  return { ...primary, reason: [primary.reason, backup.reason && `Fallback: ${backup.reason}`].filter(Boolean).join(" ") };
}

async function verifyEmailWithActor(userId, normalized, { provider, actorId, fallback = false }) {
  const cached = await cachedResult(userId, provider, "email", normalized);
  if (cached) return { ...cached, provider };
  const inconclusive = { status: "unknown", provider, cached: false };
  try {
    const { response, body, capacity } = await actorCheck(actorId, { emails: [normalized] });
    if (capacity) return { ...inconclusive, reason: capacityReason };
    if (!response.ok) return { ...inconclusive, reason: [401, 403, 404].includes(response.status)
      ? "Check the Actor ID and the GTM Apify token's Read and Run permissions."
      : `Email verifier returned HTTP ${response.status}.` };
    if (!Array.isArray(body)) return inconclusive;
    const item = body.find((row) => normalizeEmail(row?.email) === normalized);
    let status;
    const verdict = fallback && item?.is_catch_all === true ? "catch_all" : fallback ? item?.status : item?.result;
    switch (verdict) {
      case "ok":
        status = item.subresult === "mailbox_unconfirmed" ? "mailbox_unconfirmed" : "valid";
        break;
      case "valid":
        if (!fallback) return inconclusive;
        status = item.smtp_valid === true ? "valid" : "mailbox_unconfirmed";
        break;
      case "catch_all":
        status = "accept_all";
        break;
      case "invalid":
      case "disposable":
      case "do_not_mail":
      case "claimed_email":
        status = fallback ? item.status : item.result;
        break;
      default:
        return inconclusive;
    }
    return storeResult(userId, provider, "email", normalized, { status, provider }, EMAIL_CACHE_DAYS);
  } catch (error) {
    return { ...inconclusive, reason: error?.name === "TimeoutError" ? "Email verification timed out." : "Email verifier could not be reached." };
  }
}

async function verifyEmail(userId, normalized) {
  const provider = "Mu0i Email Verifier";
  if (!env.apify.token) return { status: "not_configured", provider, cached: false };
  const { emailVerifierActorId, emailFallbackActorId } = env.contactVerification;
  const primary = await verifyEmailWithActor(userId, normalized, { provider, actorId: emailVerifierActorId });
  if (!emailFallbackActorId || emailFallbackActorId === emailVerifierActorId || primary.reason === capacityReason ||
    !["unknown", "accept_all", "mailbox_unconfirmed"].includes(primary.status)) return primary;
  const backup = await verifyEmailWithActor(userId, normalized, {
    provider: "BounceVerify Email Verifier", actorId: emailFallbackActorId, fallback: true,
  });
  if (backup.status !== "unknown") return backup;
  return backup.reason ? { ...primary, reason: `Fallback: ${backup.reason}` } : primary;
}

async function mapWithConcurrency(items, concurrency, worker) {
  let cursor = 0;
  const output = new Array(items.length);
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      output[index] = await worker(items[index]);
    }
  }));
  return output;
}

function emailValues(role, record) {
  return role === "Business"
    ? [record.apollo?.email, record.apollo?.emailCandidate, record.sourceEmail]
    : [record.contact?.email, record.contact?.emailCandidate, record.sourceDetails?.email, record.email];
}

export async function verifyLeadContacts(userId, role, record, mappedLead, runState = {}) {
  const emails = [...new Set(emailValues(role, record).map((value) => String(value || "").trim()).filter(Boolean))];
  const location = mappedLead.location || "";
  const phoneKey = (phone) => normalizeInternationalPhone(phone.number, location) || `raw:${phone.number}`;
  const phones = [...new Map((mappedLead.phones || []).map((phone) => [phoneKey(phone), phone])).values()];
  const claimedEmailValues = [];
  const emailResults = await mapWithConcurrency(emails, 3, async (value) => {
    const normalized = normalizeEmail(value);
    const result = normalized
      ? await singleFlight(`email:${userId}:${normalized}`, () => verifyEmail(userId, normalized))
      : { status: "invalid_format", cached: false };
    if (result.status === "claimed_email") {
      claimedEmailValues.push(value);
      return { email: null, emailKey: emailContactKey(value), ...result };
    }
    return { email: value, emailKey: emailContactKey(value), ...result };
  });
  const phoneResults = await mapWithConcurrency(phones, 3, async (phone) => {
    const normalized = normalizeInternationalPhone(phone.number, location);
    const result = normalized
      ? await singleFlight(`whatsapp:${userId}:${normalized}`, () => verifyWhatsApp(userId, normalized, runState))
      : { status: "skipped_missing_country_code", cached: false };
    return { number: phone.number, source: phone.source, type: phone.type, ...result };
  });
  for (const phone of mappedLead.phones || []) {
    const normalized = normalizeInternationalPhone(phone.number, location);
    const result = phoneResults.find((item) => normalized
      ? normalizeInternationalPhone(item.number, location) === normalized
      : item.number === phone.number);
    if (result) {
      phone.whatsappStatus = result.status;
      if (result.provider) phone.whatsappProvider = result.provider;
      if (result.reason) phone.whatsappCheckReason = result.reason;
    }
  }
  return { emails: emailResults, phones: phoneResults, claimedEmailValues, checkedAt: new Date() };
}


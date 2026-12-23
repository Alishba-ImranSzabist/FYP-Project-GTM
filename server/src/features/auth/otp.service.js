import crypto from "node:crypto";
import { env } from "../../config/env.js";
import { ApiError } from "../../utils/ApiError.js";
import { otpEmail } from "../../utils/emailTemplates.js";
import { sendMail } from "../../config/mailer.js";
import { Otp, OTP_PURPOSES } from "./otp.model.js";

/** 6-digit code from the OS CSPRNG — never Math.random (predictable). */
const generateCode = () => crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");

/**
 * Salted hash: purpose + email + server secret are mixed in, so a leaked DB dump
 * cannot be brute-forced offline (10^6 codes is tiny without the secret).
 */
const hashCode = (code, email, purpose) =>
  crypto.createHash("sha256").update(`${code}:${email}:${purpose}:${env.jwtSecret}`).digest("hex");

/** Constant-time compare — plain === leaks timing information. */
const safeEqual = (a, b) => {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
};

/**
 * Creates (or replaces) the OTP for email + purpose and sends it by email.
 * Enforces a resend cooldown so the endpoint can't be used to flood an inbox.
 */
export async function issueOtp(email, purpose) {
  const now = Date.now();
  const code = generateCode();
  const codeHash = hashCode(code, email, purpose);
  let otp;
  try {
    // The unique email/purpose index makes concurrent requests during cooldown fail atomically.
    otp = await Otp.findOneAndUpdate({ email, purpose,
      lastSentAt: { $lte: new Date(now - env.otp.cooldownSeconds * 1000) },
    }, { $set: { codeHash, attempts: 0, expiresAt: new Date(now + env.otp.ttlMinutes * 60 * 1000), lastSentAt: new Date(now) } },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
    const existing = await Otp.findOne({ email, purpose }).select("lastSentAt");
    const seconds = Math.max(1, Math.ceil((new Date(existing?.lastSentAt ?? now).getTime() + env.otp.cooldownSeconds * 1000 - now) / 1000));
    const cooldown = ApiError.tooManyRequests(`Please wait ${seconds} seconds before requesting a new code.`);
    cooldown.retryAfter = seconds;
    throw cooldown;
  }

  const { subject, text, html } = otpEmail({ code, ttlMinutes: env.otp.ttlMinutes, purpose });
  try {
    await sendMail({ to: email, subject, text, html });
  } catch (err) {
    // Email failed (SMTP down, bad key…): drop the code we just saved so the
    // cooldown doesn't block an immediate retry, then surface a clean error.
    await Otp.deleteOne({ _id: otp._id, codeHash });
    console.error("OTP email failed:", err.message);
    throw ApiError.internal("We couldn't send the email right now. Please try again.");
  }

  return true;
}

/**
 * Verifies a submitted code for email + purpose.
 * Throws a generic "invalid or expired" error on any failure (never says which part was wrong).
 * After maxAttempts wrong guesses the code is locked and a new one must be requested.
 * On success the code is deleted so it can't be reused.
 */
export async function verifyOtp(email, purpose, code) {
  const otp = await Otp.findOne({ email, purpose }).select("+codeHash");
  if (!otp) throw ApiError.badRequest("Invalid or expired code.");

  if (otp.expiresAt.getTime() <= Date.now()) {
    await Otp.deleteOne({ _id: otp._id, codeHash: otp.codeHash, expiresAt: { $lte: new Date() } });
    throw ApiError.badRequest("Invalid or expired code.");
  }

  if (otp.attempts >= env.otp.maxAttempts) {
    throw ApiError.tooManyRequests("Too many incorrect attempts. Please request a new code.");
  }

  const activeCode = { _id: otp._id, codeHash: otp.codeHash, expiresAt: { $gt: new Date() }, attempts: { $lt: env.otp.maxAttempts } };
  if (!safeEqual(otp.codeHash, hashCode(code, email, purpose))) {
    const updated = await Otp.findOneAndUpdate(activeCode, { $inc: { attempts: 1 } }, { returnDocument: "after" });
    if (updated?.attempts >= env.otp.maxAttempts) throw ApiError.tooManyRequests("Too many incorrect attempts. Please request a new code.");
    throw ApiError.badRequest("Invalid or expired code.");
  }

  const consumed = await Otp.deleteOne(activeCode);
  if (!consumed.deletedCount) throw ApiError.badRequest("Invalid or expired code.");
  return true;
}

export { OTP_PURPOSES };

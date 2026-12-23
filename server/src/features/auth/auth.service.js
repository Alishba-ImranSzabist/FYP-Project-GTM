import crypto from "node:crypto";
import { env } from "../../config/env.js";
import { ApiError } from "../../utils/ApiError.js";
import { generateLoginChallenge, generateToken, tokenHash, verifyLoginChallenge, verifyToken } from "../../utils/generateToken.js";
import { User, USER_ROLES } from "../users/user.model.js";
import * as userService from "../users/user.service.js";
import { issueOtp, verifyOtp, OTP_PURPOSES } from "./otp.service.js";
import { Otp } from "./otp.model.js";
import { RevokedSession } from "./revokedSession.model.js";

const safeEqual = (a, b) => {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
};

const versionFilter = (user) => (user.authVersion ?? 0) === 0 ? { $in: [0, null] } : user.authVersion;

async function saveCurrentUser(user) {
  user.$where = { isActive: true, email: user.email, authVersion: versionFilter(user) };
  try { await user.save({ validateBeforeSave: false }); }
  catch (error) {
    if (error.name === "DocumentNotFoundError") throw ApiError.conflict("Your account changed. Please try again.");
    throw error;
  }
}

export async function register(data) {
  if (data.role === USER_ROLES.ADMIN) {
    const ok = env.adminInviteCode && data.adminInviteCode && safeEqual(data.adminInviteCode, env.adminInviteCode);
    if (!ok) throw ApiError.forbidden("Invalid admin invite code.");
  }

  if (await userService.findByEmail(data.email)) {
    throw ApiError.conflict("An account with this email already exists.", {
      email: "This email is already registered.",
    });
  }

  const user = await userService.createUser({
    role: data.role,
    fullName: data.fullName,
    companyName: data.role === USER_ROLES.ADMIN ? undefined : data.companyName,
    email: data.email,
    password: data.password,
  });

  // An SMTP failure must not strand an already-created account. Tell the UI
  // that it must show a retry option instead of claiming email was delivered.
  let verificationEmailSent = false;
  try {
    await issueOtp(user.email, OTP_PURPOSES.VERIFY_EMAIL);
    verificationEmailSent = true;
  } catch (err) {
    console.error("Signup OTP email failed:", err.message);
  }

  return { user: user.toPublic(), token: generateToken(user._id, user.authVersion), verificationEmailSent };
}

export async function login({ email, password, deviceId, remember = true }) {
  const user = await userService.findByEmail(email, { withPassword: true, withTrustedDevices: true });

  // same message for "no such user" and "wrong password" so attackers cannot probe for emails
  if (!user || !(await user.comparePassword(password))) {
    throw ApiError.unauthorized("Incorrect email or password.");
  }
  if (!user.isActive) throw ApiError.forbidden("This account has been deactivated.");

  // A user with an UNVERIFIED address must be able to log in using their
  // password to correct a typo. The normal API middleware still blocks access
  // to all workspace data until email verification is completed.
  if (!user.isEmailVerified) {
    return { user: user.toPublic(), token: generateToken(user._id, user.authVersion), remember };
  }

  // Unknown browser/system → email a security code before opening the session.
  const trustedEntry = deviceId ? (user.trustedDevices || []).find((d) => d.id === deviceId) : null;
  if (!trustedEntry) {
    try {
      await issueOtp(user.email, OTP_PURPOSES.LOGIN_VERIFY);
    } catch (err) {
      // 429 = resend cooldown; a code was already sent moments ago, so continue.
      if (err.statusCode !== 429) throw err;
    }
    return { requiresVerification: true, challenge: generateLoginChallenge(user, deviceId, remember) };
  }
  trustedEntry.lastSeenAt = new Date(); // refresh "last used" on the trusted device

  user.lastLoginAt = new Date();
  await saveCurrentUser(user);

  return { user: user.toPublic(), token: generateToken(user._id, user.authVersion), remember };
}

async function loginChallengeUser(challenge, email = challenge?.email) {
  if (!challenge || challenge.email !== email) throw ApiError.unauthorized("Start login again to request a new security code.");
  const user = await userService.findByEmail(email);
  if (!user?.isActive || !user.isEmailVerified || String(user._id) !== challenge.sub ||
    (user.authVersion ?? 0) !== (challenge.authVersion ?? 0)) {
    throw ApiError.unauthorized("Start login again to request a new security code.");
  }
  return user;
}

/** Second step of login from an unknown device: check the emailed code, trust the device. */
export async function verifyLogin({ email, code, deviceId }, challenge) {
  const user = await loginChallengeUser(challenge, email);
  if ((deviceId || null) !== challenge.deviceId) throw ApiError.unauthorized("Start login again from this device.");

  await verifyOtp(email, OTP_PURPOSES.LOGIN_VERIFY, code); // throws on wrong/expired/locked code

  if (deviceId) await userService.trustDevice(user._id, deviceId, user.authVersion ?? 0); // next login from here is seamless

  user.lastLoginAt = new Date();
  await saveCurrentUser(user);

  return { user: user.toPublic(), token: generateToken(user._id, user.authVersion), remember: challenge.remember };
}

/** "Resend the login code" on the verify-login screen (respects the 60s cooldown). */
export async function resendLoginCode({ email }, challenge) {
  const user = await loginChallengeUser(challenge, email);
  await issueOtp(email, OTP_PURPOSES.LOGIN_VERIFY);
  return { challenge: generateLoginChallenge(user, challenge.deviceId, challenge.remember), status: await getOtpStatus(email, OTP_PURPOSES.LOGIN_VERIFY) };
}

/** GET /api/auth/verification-status — source of truth for OTP cooldown. */
async function getOtpStatus(email, purpose) {
  const otp = await Otp.findOne({ email, purpose })
    .select("lastSentAt expiresAt attempts")
    .lean();
  const deadline = otp?.lastSentAt ? otp.lastSentAt.getTime() + env.otp.cooldownSeconds * 1000 : 0;
  return {
    email,
    resendAvailableAt: deadline ? new Date(deadline).toISOString() : null,
    resendAfterSeconds: Math.max(0, Math.ceil((deadline - Date.now()) / 1000)),
    hasActiveCode: Boolean(otp?.expiresAt?.getTime() > Date.now() && otp.attempts < env.otp.maxAttempts),
    expiresAt: otp?.expiresAt?.toISOString() ?? null,
  };
}

export async function getLoginVerificationStatus(challenge) {
  const user = await loginChallengeUser(challenge);
  return getOtpStatus(user.email, OTP_PURPOSES.LOGIN_VERIFY);
}

export async function getVerificationStatus(user) {
  if (user.isEmailVerified) {
    return { email: user.email, isEmailVerified: true, resendAvailableAt: null, resendAfterSeconds: 0, hasActiveCode: false };
  }
  return { ...await getOtpStatus(user.email, OTP_PURPOSES.VERIFY_EMAIL), isEmailVerified: false };
}

/** OTP must belong to the currently authenticated account. */
export async function verifyEmail(user, { email, code, deviceId }) {
  if (user.email !== email) throw ApiError.badRequest("Your email changed. Reload the page and try again.");
  if (user.isEmailVerified) return user;

  await verifyOtp(user.email, OTP_PURPOSES.VERIFY_EMAIL, code);
  const verified = await User.findOneAndUpdate({ _id: user._id, email, isEmailVerified: false, isActive: true,
    authVersion: versionFilter(user) },
    { $set: { isEmailVerified: true } }, { returnDocument: "after" });
  if (!verified) throw ApiError.conflict("Your account changed. Refresh and try again.");
  if (deviceId) await userService.trustDevice(verified._id, deviceId, verified.authVersion ?? 0);
  return verified;
}

/** Resend only for the authenticated user's own unverified address. */
export async function resendVerification(user) {
  if (user.isEmailVerified) throw ApiError.badRequest("This email is already verified.");
  await issueOtp(user.email, OTP_PURPOSES.VERIFY_EMAIL);
  return getVerificationStatus(user);
}

/**
 * POST /api/auth/forgot-password — always resolves quietly for unknown emails so
 * the endpoint cannot be used to probe which addresses have accounts.
 */
export async function forgotPassword({ email }) {
  const user = await userService.findByEmail(email);
  if (!user?.isActive) return;
  try {
    await issueOtp(email, OTP_PURPOSES.RESET_PASSWORD);
  } catch (error) {
    if (error.statusCode !== 429) console.error("Reset code request failed:", error.message);
  }
}

/** POST /api/auth/reset-password — check the code, set the new password. */
export async function resetPassword({ email, code, newPassword }) {
  const user = await userService.findByEmail(email, { withPassword: true });
  if (!user?.isActive) throw ApiError.badRequest("Invalid or expired code.");

  await verifyOtp(email, OTP_PURPOSES.RESET_PASSWORD, code);

  const expectedVersion = versionFilter(user);
  user.password = newPassword; // pre-save hook re-hashes it
  user.$inc("authVersion", 1);
  user.trustedDevices = [];
  user.$where = { isActive: true, email, authVersion: expectedVersion };
  try { await user.save({ validateBeforeSave: false }); }
  catch (error) {
    if (error.name === "DocumentNotFoundError") throw ApiError.conflict("Your account changed. Request a new reset code.");
    throw error;
  }
  await Otp.deleteMany({ email, purpose: OTP_PURPOSES.LOGIN_VERIFY });
}

async function revokeToken(token, payload) {
  const hash = tokenHash(token);
  try {
    await RevokedSession.updateOne({ tokenHash: hash }, { $setOnInsert: {
      tokenHash: hash, expiresAt: new Date(payload.exp * 1000),
    } }, { upsert: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
}

export async function readLoginChallenge(token) {
  let payload;
  try { payload = verifyLoginChallenge(token); }
  catch { throw ApiError.unauthorized("Start login again to request a new security code."); }
  if (await RevokedSession.exists({ tokenHash: tokenHash(token) })) throw ApiError.unauthorized("Start login again to request a new security code.");
  return payload;
}

export async function revokeLoginChallenge(token) {
  if (!token) return;
  let payload;
  try { payload = verifyLoginChallenge(token); } catch { return; }
  await revokeToken(token, payload);
}

export async function logout(token) {
  if (!token) return;
  let payload;
  try { payload = verifyToken(token); } catch { return; }
  await revokeToken(token, payload);
}

/** Edit only the unverified account. Saving an address is not a resend click. */
export async function changeVerificationEmail(user, rawEmail) {
  const email = typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw ApiError.badRequest("Enter a valid email address.");
  }
  if (user.isEmailVerified) throw ApiError.badRequest("Email is already verified.");
  if (email === user.email) {
    return { user, emailSent: false, status: await getVerificationStatus(user) };
  }

  const existing = await userService.findByEmail(email);
  if (existing) throw ApiError.conflict("This email is already registered.", { email: "Email already registered." });

  const oldEmail = user.email;
  try {
    user = await User.findOneAndUpdate({ _id: user._id, email: oldEmail, isEmailVerified: false, isActive: true, authVersion: versionFilter(user) },
      { $set: { email } }, { returnDocument: "after", runValidators: true });
  } catch (err) {
    if (err.code === 11000) throw ApiError.conflict("This email is already registered.");
    throw err;
  }
  if (!user) throw ApiError.conflict("Your account changed. Refresh and try again.");
  // Old address can no longer verify this account.
  await Otp.deleteMany({ email: oldEmail, purpose: OTP_PURPOSES.VERIFY_EMAIL });

  let emailSent = false;
  try {
    await issueOtp(email, OTP_PURPOSES.VERIFY_EMAIL);
    emailSent = true;
  } catch (err) {
    // Address remains updated. Return an honest emailSent flag; users can resend.
    console.error("Corrected-address OTP email failed:", err.message);
  }
  return { user, emailSent, status: await getVerificationStatus(user) };
}

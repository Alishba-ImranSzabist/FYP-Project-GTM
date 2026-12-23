import { ApiError } from "../utils/ApiError.js";
import { requestAuthToken, tokenHash, verifyToken } from "../utils/generateToken.js";
import { asyncHandler } from "../utils/response.js";
import { findById } from "../features/users/user.service.js";
import { RevokedSession } from "../features/auth/revokedSession.model.js";

async function authenticateRequest(req) {
  const token = requestAuthToken(req);
  if (!token) throw ApiError.unauthorized();

  let payload;
  try {
    payload = verifyToken(token);
  } catch {
    throw ApiError.unauthorized("Your session has expired. Please log in again.");
  }

  const [user, revoked] = await Promise.all([
    findById(payload.sub), RevokedSession.exists({ tokenHash: tokenHash(token) }),
  ]);
  if (!user || !user.isActive) throw ApiError.unauthorized("Account not found or deactivated.");
  if (revoked || (payload.authVersion ?? 0) !== (user.authVersion ?? 0)) {
    throw ApiError.unauthorized("Your session has expired. Please log in again.");
  }
  req.user = user;
}

/** Normal protected routes require both a session AND verified email. */
export const protect = asyncHandler(async (req, _res, next) => {
  await authenticateRequest(req);
  if (!req.user.isEmailVerified) {
    throw ApiError.forbidden("Please verify your email before accessing your workspace.");
  }
  next();
});

/** Only use this for /auth/me, email correction, OTP status, resend and verify. */
export const protectPendingEmail = asyncHandler(async (req, _res, next) => {
  await authenticateRequest(req);
  next();
});

export const authorize = (...roles) => (req, _res, next) =>
  roles.includes(req.user?.role) ? next() : next(ApiError.forbidden());

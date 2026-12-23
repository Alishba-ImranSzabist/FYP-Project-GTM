import jwt from "jsonwebtoken";
import crypto from "node:crypto";
import { env } from "../config/env.js";

export const AUTH_COOKIE = "gtm_token";
export const LOGIN_CHALLENGE_COOKIE = "gtm_login_challenge";

export const generateToken = (userId, authVersion = 0) =>
  jwt.sign({ sub: String(userId), authVersion, kind: "session" }, env.jwtSecret, {
    expiresIn: env.jwtExpiresIn, jwtid: crypto.randomUUID(),
  });

export const verifyToken = (token) => {
  const payload = jwt.verify(token, env.jwtSecret);
  if (typeof payload !== "object" || !/^[a-f\d]{24}$/i.test(payload.sub || "") ||
      (payload.kind && payload.kind !== "session")) throw new Error("Invalid session token.");
  return payload;
};

export const tokenHash = (token) => crypto.createHash("sha256").update(token).digest("hex");

export const generateLoginChallenge = (user, deviceId, remember) => jwt.sign({
  sub: String(user._id), email: user.email, authVersion: user.authVersion ?? 0,
  kind: "login_challenge", deviceId: deviceId || null, remember,
}, env.jwtSecret, { expiresIn: Math.max(60, env.otp.ttlMinutes * 60), jwtid: crypto.randomUUID() });

export function verifyLoginChallenge(token) {
  const payload = jwt.verify(token, env.jwtSecret);
  if (payload.kind !== "login_challenge") throw new Error("Invalid login challenge.");
  return payload;
}

/** httpOnly cookie: JavaScript in the browser cannot read it, which protects against XSS token theft. */
export const cookieOptions = () => ({
  httpOnly: true,
  secure: env.isProd,
  sameSite: env.isProd ? "none" : "lax",
  path: "/",
});

const tokenLifetime = (token) => Math.max(0, jwt.decode(token).exp * 1000 - Date.now());

export const setAuthCookie = (res, token, remember = true) => res.cookie(AUTH_COOKIE, token, {
  ...cookieOptions(), ...(remember && { maxAge: tokenLifetime(token) }),
});
export const clearAuthCookie = (res) => res.clearCookie(AUTH_COOKIE, cookieOptions());
export const setLoginChallengeCookie = (res, token) => res.cookie(LOGIN_CHALLENGE_COOKIE, token, {
  ...cookieOptions(), maxAge: tokenLifetime(token),
});
export const clearLoginChallengeCookie = (res) => res.clearCookie(LOGIN_CHALLENGE_COOKIE, cookieOptions());

export function requestAuthToken(req) {
  const bearer = req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7) : null;
  return req.cookies?.[AUTH_COOKIE] || bearer;
}

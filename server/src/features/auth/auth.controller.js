import { asyncHandler, sendSuccess } from "../../utils/response.js";
import { clearAuthCookie, clearLoginChallengeCookie, LOGIN_CHALLENGE_COOKIE, requestAuthToken, setAuthCookie, setLoginChallengeCookie } from "../../utils/generateToken.js";
import * as authService from "./auth.service.js";

const challengeToken = (req) => req.cookies?.[LOGIN_CHALLENGE_COOKIE];
const loginChallenge = (req) => authService.readLoginChallenge(challengeToken(req));

export const register = asyncHandler(async (req, res) => {
  const { user, token, verificationEmailSent } = await authService.register(req.body);
  await authService.revokeLoginChallenge(challengeToken(req));
  setAuthCookie(res, token);
  clearLoginChallengeCookie(res);
  sendSuccess(res, { user, verificationEmailSent }, "Account created.", 201);
});

export const login = asyncHandler(async (req, res) => {
  const result = await authService.login(req.body);
  await authService.revokeLoginChallenge(challengeToken(req));
  if (result.requiresVerification) {
    setLoginChallengeCookie(res, result.challenge);
    clearAuthCookie(res);
    return sendSuccess(res, { requiresVerification: true }, "We emailed you a security code.");
  }
  setAuthCookie(res, result.token, result.remember);
  clearLoginChallengeCookie(res);
  sendSuccess(res, { user: result.user }, "Logged in.");
});

export const verifyLogin = asyncHandler(async (req, res) => {
  const { user, token, remember } = await authService.verifyLogin(req.body, await loginChallenge(req));
  await authService.revokeLoginChallenge(challengeToken(req));
  setAuthCookie(res, token, remember);
  clearLoginChallengeCookie(res);
  sendSuccess(res, { user }, "Logged in.");
});

export const resendLoginCode = asyncHandler(async (req, res) => {
  const result = await authService.resendLoginCode(req.body, await loginChallenge(req));
  await authService.revokeLoginChallenge(challengeToken(req));
  setLoginChallengeCookie(res, result.challenge);
  sendSuccess(res, result.status, "A new security code was sent.");
});

export const loginVerificationStatus = asyncHandler(async (req, res) => {
  sendSuccess(res, await authService.getLoginVerificationStatus(await loginChallenge(req)));
});

export const verifyEmail = asyncHandler(async (req, res) => {
  const user = await authService.verifyEmail(req.user, req.body);
  sendSuccess(res, { user: user.toPublic() }, "Email verified.");
});

export const verificationStatus = asyncHandler(async (req, res) => {
  const status = await authService.getVerificationStatus(req.user);
  sendSuccess(res, status);
});

export const resendVerification = asyncHandler(async (req, res) => {
  const status = await authService.resendVerification(req.user);
  sendSuccess(res, status, "A verification code was sent to your current address.");
});

export const changeVerificationEmail = asyncHandler(async (req, res) => {
  const result = await authService.changeVerificationEmail(req.user, req.body.email);
  sendSuccess(
    res,
    { user: result.user.toPublic(), emailSent: result.emailSent, status: result.status },
    result.emailSent ? "Email updated and code sent." : "Email updated. Please request a verification code.",
  );
});

export const forgotPassword = asyncHandler(async (req, res) => {
  await authService.forgotPassword(req.body);
  sendSuccess(res, null, "If that email has an account, we've sent a 6-digit code.");
});

export const resetPassword = asyncHandler(async (req, res) => {
  await authService.resetPassword(req.body);
  await authService.revokeLoginChallenge(challengeToken(req));
  clearAuthCookie(res);
  clearLoginChallengeCookie(res);
  sendSuccess(res, null, "Password updated. You can log in with your new password.");
});

export const logout = asyncHandler(async (req, res) => {
  await authService.logout(requestAuthToken(req));
  await authService.revokeLoginChallenge(challengeToken(req));
  clearAuthCookie(res);
  clearLoginChallengeCookie(res);
  sendSuccess(res, null, "Logged out.");
});

export const me = asyncHandler(async (req, res) => {
  sendSuccess(res, { user: req.user.toPublic() });
});

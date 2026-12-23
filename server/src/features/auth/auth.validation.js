import { z } from "zod";
import { USER_ROLES } from "../users/user.model.js";
import { hasMeaningfulText } from "../../utils/wizardValidation.js";

// Work addresses are supported; we only flag a few especially common Gmail typos.
// This cannot prove that a mailbox exists — ownership is verified using OTP.
const email = z.string().trim().toLowerCase().email("Enter a valid email address.").max(254, "Enter a valid email address.");

const looksLikeGmailTypo = (address) => {
  const domain = address.split("@")[1] || "";
  return /^(?:\d+gmail\.com|gmal\.com|gmial\.com|gamil\.com|gmai\.com|gmail\.co|gmail\.con)$/.test(domain);
};

const newEmail = email.refine((value) => {
  const [mailbox, domain] = value.split("@");
  return mailbox.length <= 64 && Boolean(domain) && domain.split(".").every((label) => label.length <= 63 && !label.endsWith("-"));
}, "Enter a valid email address.").refine(
  (address) => !looksLikeGmailTypo(address),
  "This looks like a Gmail typo. Did you mean @gmail.com?",
);

const password = z
  .string()
  .min(8, "Use at least 8 characters.")
  .refine((value) => Buffer.byteLength(value, "utf8") <= 72, "Password is too long (maximum 72 bytes).")
  .regex(/\p{Lu}/u, "Include at least one uppercase letter.")
  .regex(/\p{Ll}/u, "Include at least one lowercase letter.")
  .regex(/\d/, "Include at least one number.")
  .regex(/[\p{P}\p{S}]/u, "Include at least one special character.")
  .refine((value) => !/\p{Cc}/u.test(value), "Password cannot contain control characters.");

export const fullNameSchema = z.string().trim()
  .min(2, "Enter your full name.")
  .max(80, "Full name must be at most 80 characters.")
  .regex(/^\p{L}[\p{L}\p{M}]*(?:(?:[.'’\u2010\u2011-]|\.? +)\p{L}[\p{L}\p{M}]*)*\.?$/u, "Use letters with spaces, apostrophes, hyphens or periods between name parts.")
  .refine((value) => hasMeaningfulText(value), "Enter a valid full name.");

export const companyNameSchema = z.string().trim()
  .min(2, "Enter your company name.")
  .max(120, "Company name must be at most 120 characters.")
  .regex(/^[\p{L}\p{M}\p{N} &.,'’()/+\u2010\u2011-]+$/u, "Use letters, numbers and standard company name punctuation.")
  .regex(/\p{L}/u, "Company name must contain at least one letter.");

export const registerSchema = z
  .object({
    role: z.enum(Object.values(USER_ROLES), { message: "Choose a valid account type." }),
    fullName: fullNameSchema,
    companyName: companyNameSchema.optional(),
    email: newEmail,
    password,
    adminInviteCode: z.string().trim().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.role !== USER_ROLES.ADMIN && !data.companyName) {
      ctx.addIssue({ code: "custom", path: ["companyName"], message: "Enter your company name." });
    }
    if (data.role === USER_ROLES.ADMIN && !data.adminInviteCode) {
      ctx.addIssue({ code: "custom", path: ["adminInviteCode"], message: "An admin invite code is required." });
    }
  });

// Used only when correcting an already-created, unverified account.
export const verificationEmailSchema = z.object({ email: newEmail });

const otpCode = z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code from your email.");
const deviceId = z.string().trim().min(8).max(100).optional();

export const loginSchema = z.object({
  email,
  password: z.string().min(1, "Enter your password.").max(72, "Password is too long."),
  deviceId,
  remember: z.boolean().default(true),
});

export const verifyLoginSchema = z.object({ email, code: otpCode, deviceId });
export const resendLoginCodeSchema = z.object({ email });
export const verifyEmailSchema = z.object({ email, code: otpCode, deviceId });
export const resendVerificationSchema = z.object({ email });
export const forgotPasswordSchema = z.object({ email });
export const resetPasswordSchema = z.object({ email, code: otpCode, newPassword: password });

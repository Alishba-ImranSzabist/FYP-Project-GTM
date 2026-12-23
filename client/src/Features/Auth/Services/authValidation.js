import { hasMeaningfulText } from "../../../utils/wizardValidation.js";

// Same format accepted by the server's Zod email validator, plus mailbox/domain lengths.
const EMAIL_RE = /^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+\-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/;
const GMAIL_TYPOS_RE = /^(?:\d+gmail\.com|gmal\.com|gmial\.com|gamil\.com|gmai\.com|gmail\.co|gmail\.con)$/;

export function emailValidationMessage(raw, newAddress = false) {
  const value = raw.trim().toLowerCase();
  const [mailbox, domain] = value.split("@");
  if (value.length > 254 || !EMAIL_RE.test(value) || (newAddress && (mailbox.length > 64 ||
    domain.split(".").some((label) => label.length > 63 || label.endsWith("-"))))) {
    return "Enter a valid email address.";
  }
  if (newAddress && GMAIL_TYPOS_RE.test(domain)) return "This looks like a Gmail typo. Did you mean @gmail.com?";
  return "";
}

// Keep these field rules aligned with server/src/features/auth/auth.validation.js.
export function fullNameValidationMessage(raw) {
  const value = raw.trim();
  if (value.length < 2) return "Enter your full name.";
  if (value.length > 80) return "Full name must be at most 80 characters.";
  if (!/^\p{L}[\p{L}\p{M}]*(?:(?:[.'’\u2010\u2011-]|\.? +)\p{L}[\p{L}\p{M}]*)*\.?$/u.test(value)) {
    return "Use letters with spaces, apostrophes, hyphens or periods between name parts.";
  }
  if (!hasMeaningfulText(value)) return "Enter a valid full name.";
  return "";
}

export function companyNameValidationMessage(raw) {
  const value = raw.trim();
  if (value.length < 2) return "Enter your company name.";
  if (value.length > 120) return "Company name must be at most 120 characters.";
  if (!/^[\p{L}\p{M}\p{N} &.,'’()/+\u2010\u2011-]+$/u.test(value)) {
    return "Use letters, numbers and standard company name punctuation.";
  }
  if (!/\p{L}/u.test(value)) return "Company name must contain at least one letter.";
  return "";
}

export const PASSWORD_HINT = "Use 8+ characters with uppercase, lowercase, a number and a special character.";

export function passwordValidationMessage(value) {
  if (value.length < 8) return "Use at least 8 characters.";
  if (new TextEncoder().encode(value).length > 72) return "Password is too long (maximum 72 bytes).";
  if (!/\p{Lu}/u.test(value)) return "Include at least one uppercase letter.";
  if (!/\p{Ll}/u.test(value)) return "Include at least one lowercase letter.";
  if (!/\d/.test(value)) return "Include at least one number.";
  if (!/[\p{P}\p{S}]/u.test(value)) return "Include at least one special character.";
  if (/\p{Cc}/u.test(value)) return "Password cannot contain control characters.";
  return "";
}

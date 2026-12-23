import assert from "node:assert/strict";
import { test } from "node:test";
import { companyNameValidationMessage, emailValidationMessage, fullNameValidationMessage, passwordValidationMessage } from "./authValidation.js";
import { clearSignupDrafts, readSignupDraft, saveSignupDraft } from "./signupSession.js";
import { clearAuthFlowDrafts, readCorrectionDraft, readEmailDraft, rememberReturnTo, saveCorrectionDraft, saveEmailDraft, takeReturnTo } from "./authFlowSession.js";

test("valid personal names and company names accept supported punctuation and international letters", () => {
  for (const name of [" Ayesha Khan ", "Jean-Luc O’Connor", "María García", "محمد علی", "M. Ali"]) assert.equal(fullNameValidationMessage(name), "");
  for (const company of ["3M", "7-Eleven", "A&K (Pvt.) Ltd.", "C++ Solutions"]) assert.equal(companyNameValidationMessage(company), "");
});

test("invalid and overlong personal/company names are rejected", () => {
  for (const name of ["", " ", "123????", "Ali123", "A----B", "<script>", "a".repeat(81)]) assert.ok(fullNameValidationMessage(name));
  for (const company of ["", "123456", "???", "<script>", "A".repeat(121)]) assert.ok(companyNameValidationMessage(company));
});

test("email field rejects malformed addresses and new-address typo and length errors", () => {
  for (const email of ["bad", "abc..def@example.com", "x@y", "a@b.c", "test@gmal.com", "a@domain-.test", `${"a".repeat(65)}@example.test`]) assert.ok(emailValidationMessage(email, true));
  for (const email of [" name+work@example.test ", `${"a".repeat(64)}@example.test`, "UPPER@EXAMPLE.TEST"]) assert.equal(emailValidationMessage(email, true), "");
  assert.equal(emailValidationMessage("existing@gmal.com"), "", "existing addresses can still sign in");
});

test("password complexity and bcrypt byte limit are checked", () => {
  for (const password of ["", "Ab1!", "lowercase1!", "UPPERCASE1!", "NoNumber!", "NoSymbol123", "Ab1!" + "é".repeat(35), "Abc123!\u0000"]) assert.ok(passwordValidationMessage(password));
  for (const password of ["Abcdef1!", "Ab1!" + "é".repeat(34)]) assert.equal(passwordValidationMessage(password), "");
});

test("draft persistence isolates account types, omits secrets and recovers from malformed storage", (t) => {
  const values = new Map();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  } });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, "sessionStorage", descriptor);
    else delete globalThis.sessionStorage;
  });
  saveSignupDraft("business", { fullName: "Ayesha Khan", companyName: "QA Services", email: "a@example.test", password: "Secret#123", adminInviteCode: "secret-invite" });
  assert.equal(readSignupDraft("business").email, "a@example.test");
  assert.equal(readSignupDraft("service_provider").email, "");
  assert.equal(readSignupDraft("business").password, "");
  assert.equal(readSignupDraft("business").adminInviteCode, "");
  assert.ok(!JSON.stringify([...values.values()]).includes("Secret#123"));
  values.set("gtm:signup:draft:admin", "broken json");
  assert.equal(readSignupDraft("admin").fullName, "");
  saveEmailDraft("reset", "a@example.test");
  assert.equal(readEmailDraft("reset"), "a@example.test");
  const user = { id: "user-one", email: "a@example.test" };
  saveCorrectionDraft(user, "new@example.test");
  assert.equal(readCorrectionDraft(user), "new@example.test");
  assert.equal(readCorrectionDraft({ ...user, id: "other" }), "a@example.test");
  rememberReturnTo({ pathname: "/dashboard", search: "?range=30", hash: "#review" });
  assert.equal(takeReturnTo(), "/dashboard?range=30#review");
  rememberReturnTo({ pathname: "//external.example" });
  assert.equal(takeReturnTo(), "/dashboard");
  clearSignupDrafts();
  clearAuthFlowDrafts();
  assert.equal(values.size, 0);
});

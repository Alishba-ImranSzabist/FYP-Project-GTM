import assert from "node:assert/strict";
import { test } from "node:test";
import { loginSchema, registerSchema, resetPasswordSchema } from "./auth.validation.js";
import { validate } from "../../middleware/validate.js";

const account = {
  fullName: "Ayesha Khan",
  companyName: "A&K Services (Pvt.) Ltd.",
  email: "ayesha@example.com",
  password: "Cedar#River27",
};

function invalidField(schema, data, field) {
  const result = schema.safeParse(data);
  assert.equal(result.success, false);
  assert.ok(result.error.issues.some((issue) => issue.path[0] === field));
}

for (const role of ["business", "service_provider", "admin"]) {
  const payload = role === "admin"
    ? { ...account, role, companyName: undefined, adminInviteCode: "example-invite" }
    : { ...account, role };

  test(`${role}: valid names and password accepted`, () => {
    for (const name of ["  Ayesha Khan  ", "Jean-Luc O’Connor", "M. Ali", "محمد علی", "María García"]) {
      const result = registerSchema.parse({ ...payload, fullName: name });
      assert.equal(result.fullName, name.trim());
    }
  });

  test(`${role}: invalid name and password requests rejected`, () => {
    for (const fullName of ["", "  ", "112334455????--=+++", "Ali123", "<script>", "A----B", "aaaaaa", "aB".repeat(41), 123]) {
      invalidField(registerSchema, { ...payload, fullName }, "fullName");
    }
    for (const password of ["", "Ab1!", "lowercase1!", "UPPERCASE1!", "NoDigits!", "NoSymbol123", "jjjjjj---===1111111@@@@@@@@", "Ab1!" + "é".repeat(35), "Abc123!\u0000", 123]) {
      invalidField(registerSchema, { ...payload, password }, "password");
    }
    const req = { body: { ...payload, fullName: "<script>", password: "12345678" } };
    validate(registerSchema)(req, {}, (error) => {
      assert.equal(error.statusCode, 400);
      assert.ok(error.errors.fullName);
      assert.ok(error.errors.password);
    });
  });
}

test("company name is required for business and service provider, with legitimate punctuation and digits allowed", () => {
  for (const role of ["business", "service_provider"]) {
    for (const companyName of ["3M", "7-Eleven", "A&K Services (Pvt.) Ltd.", "C++ Solutions"]) {
      assert.equal(registerSchema.safeParse({ ...account, role, companyName }).success, true);
    }
    for (const companyName of [undefined, "", "   ", "1234567", "112222222????++>>>>", "<script>", "A".repeat(121), 123]) {
      invalidField(registerSchema, { ...account, role, companyName }, "companyName");
    }
  }
});

test("admin registration requires an invitation", () => {
  invalidField(registerSchema, { ...account, role: "admin", adminInviteCode: " " }, "adminInviteCode");
});

test("new address format and length boundaries are enforced", () => {
  for (const email of ["abc..def@example.com", "example@domain-.com", `${"a".repeat(65)}@example.com`, "test@gmal.com", "test@domain.c", "x@y", "bad address@example.com"]) {
    invalidField(registerSchema, { ...account, role: "business", email }, "email");
  }
  for (const email of [`${"a".repeat(64)}@example.com`, "name+work@example.com", "  UPPER@EXAMPLE.COM  "]) {
    assert.equal(registerSchema.safeParse({ ...account, role: "business", email }).success, true);
  }
});

test("password reset uses the new rules while existing passwords can still log in", () => {
  const data = { email: account.email, code: "123456" };
  assert.equal(resetPasswordSchema.safeParse({ ...data, newPassword: account.password }).success, true);
  invalidField(resetPasswordSchema, { ...data, newPassword: "oldpassword123" }, "newPassword");
  assert.equal(loginSchema.safeParse({ email: account.email, password: "oldpassword123" }).success, true);
});

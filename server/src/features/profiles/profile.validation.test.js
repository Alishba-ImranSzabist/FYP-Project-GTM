import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { businessProfileSchema, serviceProviderProfileSchema } from "./profile.validation.js";
import { BusinessProfile } from "./businessProfile.model.js";
import { ServiceProviderProfile } from "./serviceProviderProfile.model.js";
import { updateProfileSchema, adminProfileUpdateSchema } from "../users/user.validation.js";

const firstMessage = (result) => result.error?.issues?.[0]?.message;

const validBusiness = {
  businessName: "Northstar Growth",
  industry: "E-commerce",
  productDescription: "We sell skincare essentials for sensitive skin.",
  targetMarket: "UK & EU, women 25-40",
  sellsProducts: true,
};

const validProvider = {
  skills: ["Copywriting", "Email sequences"],
  experience: "5 years running outreach for D2C brands.",
  portfolio: ["https://example.com/work", "https://dribbble.com/shots/abc"],
};

const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jkxoAAAAASUVORK5CYII=";

test("account updates enforce signup name rules and restrict identity fields", () => {
  assert.equal(updateProfileSchema.safeParse({ fullName: "Jean-Luc O’Connor", companyName: "A&K Services" }).success, true);
  for (const input of [{ fullName: "123???" }, { fullName: "A".repeat(81) }, { companyName: "123" }, { companyName: "" }, { email: "other@example.test" }, { role: "admin" }, { password: "password" }, { userId: "other" }]) {
    assert.equal(updateProfileSchema.safeParse(input).success, false);
  }
  assert.equal(adminProfileUpdateSchema.safeParse({ companyName: null }).success, true);
  assert.equal(updateProfileSchema.safeParse({ companyName: null }).success, false);
});

test("avatar validation allows raster image data URLs and removal, rejects spoofed/unsupported/oversized data", () => {
  assert.equal(updateProfileSchema.safeParse({ avatar: png }).success, true);
  assert.equal(updateProfileSchema.safeParse({ avatar: null }).success, true);
  for (const avatar of ["https://example.test/image.png", "data:image/svg+xml;base64,PHN2Zz4=", "data:image/png;base64,YWJj", "data:image/jpeg;base64,invalid", png.replace("image/png", "image/jpeg"), "data:image/png;base64," + "A".repeat(600001)]) {
    assert.equal(updateProfileSchema.safeParse({ avatar }).success, false);
  }
});

test("business and provider text rejects numeric-only or control-character content and accepts sensible technical terms", () => {
  for (const [field, value] of [["businessName", "123???"], ["industry", "99999"], ["productDescription", "???"], ["targetMarket", "bad\u0000text"]]) {
    assert.equal(businessProfileSchema.safeParse({ ...validBusiness, [field]: value }).success, false);
  }
  assert.equal(serviceProviderProfileSchema.safeParse({ skills: ["C++", "R", "3D design"], experience: "5 years\nWorking with SMEs" }).success, true);
  for (const skills of [["123"], ["???"], ["Design", "design"], ["skill\u0000"]]) assert.equal(serviceProviderProfileSchema.safeParse({ skills }).success, false);
});

test("portfolio links reject credentials, malformed URLs and duplicates", () => {
  for (const portfolio of [["https://"], ["javascript:alert(1)"], ["https://user:password@example.com/"], ["https://example.com/a b"], ["https://EXAMPLE.com", "https://example.com/"]]) {
    assert.equal(serviceProviderProfileSchema.safeParse({ portfolio }).success, false);
  }
  assert.equal(serviceProviderProfileSchema.safeParse({ portfolio: ["https://example.com/work", "http://example.org/path"] }).success, true);
});

describe("businessProfileSchema", () => {
  test("accepts a full valid payload", () => {
    const result = businessProfileSchema.safeParse(validBusiness);
    assert.equal(result.success, true);
  });

  test("accepts a minimal payload with only businessName", () => {
    const result = businessProfileSchema.safeParse({ businessName: "Acme" });
    assert.equal(result.success, true);
  });

  test("trims whitespace on strings", () => {
    const result = businessProfileSchema.safeParse({ businessName: "  Acme  " });
    assert.equal(result.success, true);
    assert.equal(result.data.businessName, "Acme");
  });

  test("requires businessName", () => {
    const result = businessProfileSchema.safeParse({ industry: "Retail" });
    assert.equal(result.success, false);
    assert.match(firstMessage(result), /business name/i);
  });

  test("rejects a businessName shorter than 2 characters", () => {
    const result = businessProfileSchema.safeParse({ businessName: "A" });
    assert.equal(result.success, false);
  });

  test("rejects a businessName longer than 120 characters", () => {
    const result = businessProfileSchema.safeParse({ businessName: "x".repeat(121) });
    assert.equal(result.success, false);
  });

  test("rejects optional text over its length limit", () => {
    const result = businessProfileSchema.safeParse({
      businessName: "Acme",
      targetMarket: "x".repeat(501),
    });
    assert.equal(result.success, false);
    assert.match(firstMessage(result), /too long/i);
  });

  test("rejects a non-boolean sellsProducts", () => {
    const result = businessProfileSchema.safeParse({ businessName: "Acme", sellsProducts: "yes" });
    assert.equal(result.success, false);
  });

  test("rejects unknown fields (strict)", () => {
    const result = businessProfileSchema.safeParse({ businessName: "Acme", hacker: "1" });
    assert.equal(result.success, false);
  });

  test("partial() allows single-field updates (PATCH) but stays strict", () => {
    const one = businessProfileSchema.partial().safeParse({ targetMarket: "UK buyers" });
    assert.equal(one.success, true);
    const unknown = businessProfileSchema.partial().safeParse({ hacker: "1" });
    assert.equal(unknown.success, false);
  });
});

describe("serviceProviderProfileSchema", () => {
  test("accepts a full valid payload", () => {
    const result = serviceProviderProfileSchema.safeParse(validProvider);
    assert.equal(result.success, true);
  });

  test("accepts an empty object (everything is optional)", () => {
    const result = serviceProviderProfileSchema.safeParse({});
    assert.equal(result.success, true);
  });

  test("accepts empty skills / portfolio arrays", () => {
    const result = serviceProviderProfileSchema.safeParse({ skills: [], portfolio: [] });
    assert.equal(result.success, true);
  });

  test("rejects an empty-string skill", () => {
    const result = serviceProviderProfileSchema.safeParse({ skills: ["Copywriting", "   "] });
    assert.equal(result.success, false);
  });

  test("rejects a skill over 50 characters", () => {
    const result = serviceProviderProfileSchema.safeParse({ skills: ["x".repeat(51)] });
    assert.equal(result.success, false);
    assert.match(firstMessage(result), /50 characters/);
  });

  test("rejects more than 30 skills", () => {
    const result = serviceProviderProfileSchema.safeParse({
      skills: Array.from({ length: 31 }, (_, i) => `skill-${i}`),
    });
    assert.equal(result.success, false);
    assert.match(firstMessage(result), /30 skills/);
  });

  test("rejects a non-array skills value", () => {
    const result = serviceProviderProfileSchema.safeParse({ skills: "copywriting" });
    assert.equal(result.success, false);
  });

  test("rejects an invalid portfolio URL", () => {
    const result = serviceProviderProfileSchema.safeParse({ portfolio: ["not-a-url"] });
    assert.equal(result.success, false);
    assert.match(firstMessage(result), /valid URL/i);
  });

  test("rejects non-http(s) URLs such as mailto", () => {
    const result = serviceProviderProfileSchema.safeParse({ portfolio: ["mailto:hi@example.com"] });
    assert.equal(result.success, false);
  });

  test("rejects more than 10 portfolio links", () => {
    const result = serviceProviderProfileSchema.safeParse({
      portfolio: Array.from({ length: 11 }, (_, i) => `https://example.com/${i}`),
    });
    assert.equal(result.success, false);
    assert.match(firstMessage(result), /10 portfolio/);
  });

  test("rejects experience over 500 characters", () => {
    const result = serviceProviderProfileSchema.safeParse({ experience: "x".repeat(501) });
    assert.equal(result.success, false);
  });

  test("rejects unknown fields (strict)", () => {
    const result = serviceProviderProfileSchema.safeParse({ userId: "someone-else" });
    assert.equal(result.success, false);
  });
});

describe("profile models", () => {
  test("BusinessProfile: userId required + unique, businessName required, timestamps on", () => {
    const userId = BusinessProfile.schema.path("userId");
    assert.equal(userId.isRequired, true);
    assert.equal(userId.options.unique, true);
    assert.equal(userId.options.ref, "User");
    assert.equal(BusinessProfile.schema.path("businessName").isRequired, true);
    assert.equal(BusinessProfile.schema.path("sellsProducts").instance, "Boolean");
    assert.ok(BusinessProfile.schema.path("createdAt"));
    assert.ok(BusinessProfile.schema.path("updatedAt"));
  });

  test("ServiceProviderProfile: userId required + unique, arrays default to [], timestamps on", () => {
    const userId = ServiceProviderProfile.schema.path("userId");
    assert.equal(userId.isRequired, true);
    assert.equal(userId.options.unique, true);
    assert.equal(userId.options.ref, "User");
    const doc = new ServiceProviderProfile({});
    assert.deepEqual(doc.skills, []);
    assert.deepEqual(doc.portfolio, []);
    assert.ok(ServiceProviderProfile.schema.path("createdAt"));
    assert.ok(ServiceProviderProfile.schema.path("updatedAt"));
  });
});


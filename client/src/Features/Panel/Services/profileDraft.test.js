import { test } from "node:test";
import assert from "node:assert/strict";
import { changedFields, clearProfileDraft, readProfileDraft, saveProfileDraft } from "./profileDraft.js";
import { ROLE_PROFILE_CONFIG, profileProgress, validPortfolioLink } from "../roleProfile.js";

test("profile draft preserves changed fields only, including removed photo, isolates users and ignores malformed data", (t) => {
  const storage = new Map();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
    getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: (key) => storage.delete(key),
  } });
  t.after(() => descriptor ? Object.defineProperty(globalThis, "sessionStorage", descriptor) : delete globalThis.sessionStorage);
  const user = { role: "business", id: "user-one" };
  const base = { fullName: "Ayesha Khan", industry: "Retail" };
  saveProfileDraft(user, base, { ...base, industry: "Textiles" }, "old-photo", null);
  assert.deepEqual(readProfileDraft(user, { ...base, fullName: "Updated Name" }, "old-photo"), {
    values: { fullName: "Updated Name", industry: "Textiles" }, avatar: null,
  });
  const other = { ...user, id: "user-two" };
  assert.deepEqual(readProfileDraft(other, base, null), { values: base, avatar: null });
  assert.deepEqual(changedFields({ skills: ["Design"] }, { skills: ["Design"] }), {});
  clearProfileDraft(user);
  assert.equal(storage.size, 0);
  storage.set("gtm:profile:draft:business:user-one", "broken json");
  assert.deepEqual(readProfileDraft(user, base, null), { values: base, avatar: null });
});

test("client role validators reject invalid names, text, pending skills and links", () => {
  const business = ROLE_PROFILE_CONFIG.business;
  assert.ok(business.validate({ ...business.empty, businessName: "1234", industry: "???" }).businessName);
  assert.ok(business.validate({ ...business.empty, businessName: "QA Services", targetMarket: "123" }).targetMarket);
  assert.deepEqual(business.validate({ ...business.empty, businessName: "3M" }), {});
  const provider = ROLE_PROFILE_CONFIG.service_provider;
  assert.ok(provider.validate({ ...provider.empty, skills: ["123"] }).skills);
  assert.ok(provider.validate({ ...provider.empty, skillDraft: "Design" }).skillDraft);
  assert.ok(provider.validate({ ...provider.empty, portfolio: [""] }).portfolio);
  assert.ok(provider.validate({ ...provider.empty, portfolio: ["https://example.test", "https://EXAMPLE.test/"] }).portfolio);
  assert.equal(validPortfolioLink("https://user:pass@example.test/"), false);
  assert.deepEqual(provider.validate({ ...provider.empty, skills: ["C++", "R"], portfolio: ["https://example.test/work"] }), {});
});

test("profile completion reflects actual saved fields and optional photo", () => {
  const user = { fullName: "Ayesha Khan", email: "a@example.test", companyName: "Company" };
  const profile = { businessName: "Company", industry: "Textiles", productDescription: "Products", targetMarket: "Retail customers" };
  assert.equal(profileProgress(user, ROLE_PROFILE_CONFIG.business, null).percent, 17);
  assert.equal(profileProgress(user, ROLE_PROFILE_CONFIG.business, profile).percent, 83);
  assert.equal(profileProgress({ ...user, avatar: "photo" }, ROLE_PROFILE_CONFIG.business, profile).percent, 100);
  assert.equal(profileProgress(user, ROLE_PROFILE_CONFIG.service_provider, { skills: ["Design"] }).percent, 40);
});

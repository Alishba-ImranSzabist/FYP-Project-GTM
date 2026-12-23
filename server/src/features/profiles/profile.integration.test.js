import assert from "node:assert/strict";
import { test } from "node:test";
import { startAuthHarness } from "../auth/tests/authHarness.js";

const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jkxoAAAAASUVORK5CYII=";

test("Profile and account settings HTTP/MongoDB integration", { skip: process.env.PROFILE_TEST_MONGO !== "1" }, async (t) => {
  const harness = await startAuthHarness();
  t.after(harness.close);
  const { User, url } = harness;
  const { generateToken } = await import("../../utils/generateToken.js");
  const { BusinessProfile } = await import("./businessProfile.model.js");
  const { ServiceProviderProfile } = await import("./serviceProviderProfile.model.js");
  async function actor(role, label, verified = true) {
    const user = await User.create({ role, email: `${label}@example.test`, fullName: "QA Account", companyName: "QA Company", password: "Cedar#River27", isEmailVerified: verified });
    const token = generateToken(user._id, user.authVersion);
    return { user, token };
  }
  async function request(endpoint, actor, method = "GET", body) {
    const response = await fetch(`${url}/api${endpoint}`, { method,
      headers: { ...(actor && { Authorization: `Bearer ${actor.token}` }), ...(body && { "Content-Type": "application/json" }) },
      ...(body && { body: JSON.stringify(body) }),
    });
    return { status: response.status, json: await response.json() };
  }
  const [business, provider, admin, other, pending] = await Promise.all([
    actor("business", "business"), actor("service_provider", "provider"), actor("admin", "admin"), actor("business", "other"), actor("business", "pending", false),
  ]);
  const businessData = { businessName: "QA Laundry", industry: "Hospitality", productDescription: "Hotel laundry services", targetMarket: "Hotel owners", sellsProducts: false };
  const providerData = { skills: ["Video editing", "C++"], experience: "5 years working with local businesses", portfolio: ["https://example.test/work"] };

  await t.test("unauthenticated, pending and wrong-role requests are denied", async () => {
    assert.equal((await request("/profiles/me", null)).status, 401);
    assert.equal((await request("/users/me", pending, "PATCH", { fullName: "New Name" })).status, 403);
    assert.equal((await request("/profiles/me", admin)).status, 403);
    assert.equal((await request("/profiles/me", admin, "POST", businessData)).status, 403);
    assert.equal((await request("/profiles/me", business, "POST", providerData)).status, 400);
    assert.equal((await request("/profiles/me", provider, "POST", businessData)).status, 400);
  });

  await t.test("business creates a single profile under its own account and updates individual fields", async () => {
    assert.equal((await request("/profiles/me", business)).json.data.profile, null);
    assert.equal((await request("/profiles/me", business, "PATCH", { industry: "Textiles" })).status, 404);
    const results = await Promise.all([request("/profiles/me", business, "POST", businessData), request("/profiles/me", business, "POST", businessData)]);
    assert.ok(results.every(({ status }) => status === 200));
    assert.equal(await BusinessProfile.countDocuments({ userId: business.user._id }), 1);
    const patches = await Promise.all([request("/profiles/me", business, "PATCH", { industry: "Textiles" }), request("/profiles/me", business, "PATCH", { targetMarket: "Local buyers" })]);
    assert.ok(patches.every(({ status }) => status === 200));
    const saved = (await request("/profiles/me", business)).json.data.profile;
    assert.equal(saved.industry, "Textiles");
    assert.equal(saved.targetMarket, "Local buyers");
    assert.equal(saved.businessName, businessData.businessName);
    assert.equal((await request("/profiles/me", other)).json.data.profile, null);
    assert.equal((await request("/profiles/me", other, "POST", { ...businessData, userId: business.user._id })).status, 400);
    assert.equal(await BusinessProfile.countDocuments(), 1);
  });

  await t.test("service provider saves skills and links, rejects duplicates, invalid URLs and oversized inputs", async () => {
    const saved = await request("/profiles/me", provider, "POST", providerData);
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.json.data.profile.skills, providerData.skills);
    for (const body of [{ skills: ["123"] }, { skills: ["Design", "design"] }, { experience: "x".repeat(501) }, { portfolio: ["https://"] }, { portfolio: ["https://user:pass@example.test"] }, { portfolio: ["https://example.test", "https://example.test/"] }]) {
      assert.equal((await request("/profiles/me", provider, "PATCH", body)).status, 400);
    }
    assert.equal((await request("/profiles/me", provider, "PATCH", { skills: ["Design"], portfolio: [] })).status, 200);
    const profile = await ServiceProviderProfile.findOne({ userId: provider.user._id });
    assert.deepEqual(profile.skills, ["Design"]);
    assert.deepEqual(profile.portfolio, []);
    assert.equal(profile.experience, providerData.experience);
  });

  await t.test("account field validation, photo validation, profile isolation and admin company removal", async () => {
    for (const account of [business, provider, admin]) {
      for (const body of [{ fullName: "123???" }, { companyName: "123" }, { role: "admin" }, { isEmailVerified: true }, { email: "new@example.test" }, { avatar: "data:image/svg+xml;base64,PHN2Zz4=" }, { avatar: "data:image/png;base64,YWJj" }, {}]) {
        assert.equal((await request("/users/me", account, "PATCH", body)).status, 400);
      }
      const result = await request("/users/me", account, "PATCH", { fullName: "Ayesha Khan", avatar: png });
      assert.equal(result.status, 200);
      assert.equal(result.json.data.user.avatar, png);
      assert.equal(result.json.data.user.password, undefined);
      assert.equal(result.json.data.user.role, account.user.role);
    }
    assert.equal((await request("/users/me", business, "PATCH", { companyName: null })).status, 400);
    assert.equal((await request("/users/me", admin, "PATCH", { companyName: null, avatar: null })).status, 200);
    const savedAdmin = await User.findById(admin.user._id);
    assert.equal(savedAdmin.companyName, null);
    assert.equal(savedAdmin.avatar, null);
    assert.equal((await User.findById(other.user._id)).fullName, "QA Account");
    assert.equal((await User.findById(provider.user._id)).avatar, png);
  });

  await t.test("invalid business field values do not overwrite saved profile and deactivated account cannot edit", async () => {
    for (const body of [{ businessName: "123??" }, { industry: "???" }, { productDescription: "x".repeat(2001) }, { targetMarket: "123" }, { sellsProducts: "true" }, {}]) {
      assert.equal((await request("/profiles/me", business, "PATCH", body)).status, 400);
    }
    assert.equal((await BusinessProfile.findOne({ userId: business.user._id })).businessName, businessData.businessName);
    await User.updateOne({ _id: other.user._id }, { $set: { isActive: false } });
    assert.equal((await request("/users/me", other, "PATCH", { fullName: "Other Name" })).status, 401);
  });
  assert.equal(harness.messages.length, 0);
});

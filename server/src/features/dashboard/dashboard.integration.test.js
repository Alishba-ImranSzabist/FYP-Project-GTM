import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";

test("All dashboard roles return scoped, validated statistics and promotional activity", {
  skip: process.env.DASHBOARD_INTEGRATION_TEST !== "1",
  timeout: 90000,
}, async () => {
  const database = `gtm_dashboard_test_${process.pid}_${randomUUID().replaceAll("-", "")}`;
  process.env.MONGO_URI = `mongodb://127.0.0.1:27017/${database}`;
  process.env.JWT_SECRET = randomUUID();
  for (const key of ['APIFY_TOKEN', 'APOLLO_API_KEY', 'FULLENRICH_API_KEY', 'GEMINI_API_KEY', 'AI_API_KEY', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN']) process.env[key] = '';
  const { default: mongoose } = await import("mongoose");
  const { default: app } = await import("../../app.js");
  const { User } = await import("../users/user.model.js");
  const { Campaign } = await import("../campaigns/campaign.model.js");
  const { ServiceListing } = await import("../serviceListings/serviceListing.model.js");
  const { Lead } = await import("../dataEnrichment/dataEnrichment.models.js");
  const { OpportunityScan } = await import("../opportunities/opportunity.models.js");
  const { BusinessLeadQualificationRun, ServiceLeadQualificationRun } = await import("../leadQualification/leadQualification.models.js");
  const { PromoContent } = await import("../promotionalContent/promo.models.js");
  const { AIRecommendationAttempt } = await import("../aiRecommendations/models/aiRecommendationAttempt.model.js");
  const { AUTH_COOKIE, generateToken } = await import("../../utils/generateToken.js");
  const id = () => new mongoose.Types.ObjectId();
  const ago = days => new Date(Date.now() - days * 86400000);
  let server;
  try {
    await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 5000 });
    const actors = await User.create(["business", "service_provider", "admin", "business", "service_provider"].map((role, i) => ({
      fullName: `Dashboard Test ${i}`, email: `dashboard-${i}@example.invalid`,
      password: randomUUID(), role, isEmailVerified: i !== 4,
    })));
    const [business, service, admin, other, unverified] = actors;
    const campaign = id(), otherCampaign = id(), listing = id();
    const job = id(), scan = id();
    await Campaign.collection.insertMany([
      { _id: campaign, userId: business._id, name: "Test campaign", status: "active", createdAt: ago(1) },
      { _id: otherCampaign, userId: other._id, name: "Other campaign", status: "active", createdAt: ago(1) },
    ]);
    await ServiceListing.collection.insertOne({ _id: listing, userId: service._id, name: "Test service", status: "active", createdAt: ago(1) });
    await Lead.collection.insertMany([
      { jobId: job, campaignId: campaign, userId: business._id, sourceId: "recent", createdAt: ago(1) },
      { jobId: job, campaignId: campaign, userId: business._id, sourceId: "older", createdAt: ago(15) },
      { jobId: id(), campaignId: otherCampaign, userId: other._id, sourceId: "other", createdAt: ago(1) },
    ]);
    await OpportunityScan.collection.insertMany([
      { _id: scan, userId: service._id, serviceId: listing, status: "completed", results: [{ id: "one" }, { id: "two" }], createdAt: ago(1) },
      { userId: service._id, serviceId: listing, status: "cancelled", results: [{ id: "partial" }], createdAt: ago(2) },
      { userId: service._id, serviceId: listing, status: "completed", results: [{ id: "older" }], createdAt: ago(60) },
      { userId: service._id, serviceId: listing, status: "failed", results: [{ id: "failed" }], createdAt: ago(2) },
    ]);
    const qualification = (user, contextId, sourceRunId, role) => ({
      userId: user._id, contextId, sourceRunId, role, status: "completed", createdAt: ago(1),
      leads: [{ sourceLeadId: "qualified", status: "Qualified", decision: "Pending" }],
    });
    const latestBusinessRun = qualification(business, campaign, job, "Business");
    latestBusinessRun.leads.push({ sourceLeadId: "reclassified", status: "Not Qualified", decision: "Pending" });
    await BusinessLeadQualificationRun.collection.insertMany([
      { ...qualification(business, campaign, job, "Business"), createdAt: ago(2),
        leads: [{ sourceLeadId: "reclassified", status: "Qualified", decision: "Pending" }] },
      latestBusinessRun,
    ]);
    await ServiceLeadQualificationRun.collection.insertOne(qualification(service, listing, scan, "Service"));
    const promo = (user, source, role, status, imageState, days) => ({
      userId: user._id, ...source, ...(role && { role }), requestId: randomUUID(),
      rootId: id(), version: 1, type: "Post", textState: "ready", status, imageState,
      createdAt: ago(days),
    });
    await PromoContent.collection.insertMany([
      promo(business, { campaignId: campaign }, null, "Draft", "ready", 1),
      promo(business, { campaignId: campaign }, "business", "Draft", "failed", 15),
      promo(service, { serviceId: listing }, "service_provider", "Draft", "ready", 1),
      promo(service, { serviceId: listing }, "service_provider", "Approved", "ready", 1),
      promo(other, { campaignId: otherCampaign }, "business", "Draft", "ready", 1),
    ]);
    await AIRecommendationAttempt.collection.insertMany([
      { userId: business._id, campaignId: campaign, outcome: "gemini", createdAt: ago(1) },
      { userId: business._id, campaignId: campaign, outcome: "failed", createdAt: ago(1) },
    ]);
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}/api/dashboard`;
    async function request(query, actor, token) {
      const response = await fetch(base + query, { headers: actor || token ? {
        Cookie: `${AUTH_COOKIE}=${token || generateToken(actor._id)}`,
      } : {} });
      return { status: response.status, cache: response.headers.get("cache-control"), data: (await response.json()).data };
    }
    assert.equal((await request("")).status, 401);
    assert.equal((await request("", null, "invalid-session")).status, 401);
    assert.equal((await request("", unverified)).status, 403);
    for (const query of ["?days=0", "?days=7.5", "?days=7&days=30", "?days=abc", "?days=7&userId=other"]) {
      assert.equal((await request(query, business)).status, 400);
    }
    const b7 = await request("?days=7", business);
    assert.equal(b7.status, 200);
    assert.equal(b7.cache, "no-store");
    assert.deepEqual(b7.data.stats, [1, 1, 1]);
    assert.deepEqual(b7.data.distribution, [1, 1]);
    assert.equal(b7.data.pending, 1);
    assert.equal(b7.data.drafts, 1);
    assert.equal(b7.data.activity[1].reduce((sum, count) => sum + count, 0), 1);
    const b30 = (await request("", business)).data;
    assert.deepEqual(b30.stats, [1, 2, 1]);
    assert.equal(b30.drafts, 2);
    const s7 = (await request("?days=7", service)).data;
    assert.deepEqual(s7.stats, [1, 3, 1]);
    assert.deepEqual(s7.distribution, [3, 1]);
    assert.equal(s7.activity[0].reduce((sum, count) => sum + count, 0), 4);
    assert.deepEqual((await request('?days=90', service)).data.stats, [1, 4, 1]);
    const otherData = (await request('?days=7', other)).data;
    assert.deepEqual(otherData.stats, [1, 1, 0]);
    assert.deepEqual(otherData.distribution, [1, 0]);
    assert.equal(s7.drafts, 1);
    const overview = (await request("?days=30", admin)).data;
    assert.deepEqual(overview.stats, [5, 2, 4]);
    assert.deepEqual(overview.distribution, [2, 2]);
    assert.equal(overview.usage[0].success, 50);
    assert.equal(overview.usage[1].requests, 3);
    assert.equal(overview.usage[2].requests, 5);
    assert.equal(overview.usage[2].success, 80);
    assert.equal(overview.usage[3].success, 33);
    for (const data of [b7.data, b30, s7, overview]) {
      assert.equal(data.activity.length, 2);
      assert.ok(data.activity.every(values => values.length === 12 && values.every(Number.isSafeInteger)));
    }
    console.log("DASHBOARD_API_OK role scope, dates, auth, charts, drafts and usage");
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    if (mongoose.connection.readyState === 1 && mongoose.connection.name === database) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});

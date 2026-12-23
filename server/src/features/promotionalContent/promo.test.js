import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

process.env.MONGO_URI ||= "mongodb://127.0.0.1:27017/promo-test";
process.env.JWT_SECRET ||= "test-secret";
process.env.AI_API_KEY = "test-only";
process.env.AI_BASE_URL = "https://text.example.invalid/v1";
const { PromoQuota, IMAGE_SIZES, PromoContent, PromoPolicy } = await import("./promo.models.js");
const { reserveImage, checkReelQuota } = await import("./promo.quota.js");
const { generatePromoImage, decodeGeneratedImage } = await import("./promo.image.js");
const { generatedContent, generatedReel, generatePromoText } = await import("./promo.ai.js");
const { createContentImage } = await import("./promo.service.js");
const { AIRecommendationConfig } = await import("../aiRecommendations/models/aiRecommendationConfig.model.js");
const { AIRecommendation } = await import("../aiRecommendations/models/aiRecommendation.model.js");
const { Campaign } = await import("../campaigns/campaign.model.js");
const { BusinessProfile } = await import("../profiles/businessProfile.model.js");
const { Lead } = await import("../dataEnrichment/dataEnrichment.models.js");
const { BusinessLeadPipeline, BusinessLeadQualificationRun } = await import("../leadQualification/leadQualification.models.js");
const { loadPromoContext } = await import("./promo.context.js");

function mockQuotas(t) {
  const entries = new Map();
  t.mock.method(PromoQuota, "findOneAndUpdate", async (query, update, options) => {
    const current = entries.get(query.key) || { count: 0, neurons: 0 };
    if (current.count >= query.count.$lt || current.neurons > query.neurons.$lte) {
      if (!options.upsert) return null;
      throw Object.assign(new Error("Duplicate key"), { code: 11000 });
    }
    const next = { count: current.count + update.$inc.count, neurons: current.neurons + update.$inc.neurons };
    entries.set(query.key, next);
    return next;
  });
  t.mock.method(PromoQuota, "updateOne", async (query, update) => {
    entries.get(query.key).count += update.$inc.count;
  });
  return entries;
}

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aK4YAAAAASUVORK5CYII=";

function mockCloudflareCredentials(t) {
  const oldId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const oldToken = process.env.CLOUDFLARE_API_TOKEN;
  process.env.CLOUDFLARE_ACCOUNT_ID = "0123456789abcdef0123456789abcdef";
  process.env.CLOUDFLARE_API_TOKEN = "test-only";
  t.after(() => {
    if (oldId === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
    else process.env.CLOUDFLARE_ACCOUNT_ID = oldId;
    if (oldToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
    else process.env.CLOUDFLARE_API_TOKEN = oldToken;
  });
}

test("shared daily reservation prevents excess image requests and releases unused user quota", async t => {
  const entries = mockQuotas(t);
  const policy = { daily: 2, globalDaily: 2 };
  await reserveImage("one", policy, IMAGE_SIZES.Post);
  await reserveImage("two", policy, IMAGE_SIZES.Story);
  await assert.rejects(reserveImage("one", policy, IMAGE_SIZES.Post), { statusCode: 429 });
  const global = [...entries].find(([key]) => key.endsWith("images:global"))[1];
  const firstUser = [...entries].find(([key]) => key.endsWith("image:one"))[1];
  assert.equal(global.count, 2);
  assert.equal(global.neurons, 314);
  assert.equal(firstUser.count, 1);
});

test("Reel preflight checks all missing scene images against user and global quota", async t => {
  let userCount = 3;
  let globalCount = 10;
  let neurons = 2000;
  t.mock.method(PromoQuota, "find", ({ key }) => ({
    lean: async () => [{ key: key.$in[0], count: userCount }, { key: key.$in[1], count: globalCount, neurons }],
  }));
  const policy = { daily: 5, globalDaily: 50 };
  await assert.rejects(checkReelQuota("user", policy, 3, IMAGE_SIZES.Story), { statusCode: 429 });
  await checkReelQuota("user", policy, 2, IMAGE_SIZES.Story);
  userCount = 0;
  globalCount = 49;
  await assert.rejects(checkReelQuota("user", policy, 3, IMAGE_SIZES.Story), { statusCode: 429 });
  globalCount = 10;
  neurons = 9343;
  await checkReelQuota("user", policy, 1, IMAGE_SIZES.Story);
  neurons = 9344;
  await assert.rejects(checkReelQuota("user", policy, 1, IMAGE_SIZES.Story), { statusCode: 429 });
  await checkReelQuota("user", policy, 0, IMAGE_SIZES.Story);
});

test("40 per user and 100 shared requests still stop at the 9500 neuron budget", async t => {
  const entries = mockQuotas(t);
  const policy = { daily: 40, globalDaily: 100 };
  for (let i = 0; i < 40; i += 1) await reserveImage("one", policy, IMAGE_SIZES.Story);
  await assert.rejects(reserveImage("one", policy, IMAGE_SIZES.Story), { statusCode: 429 });
  for (let i = 0; i < 20; i += 1) await reserveImage("two", policy, IMAGE_SIZES.Story);
  await assert.rejects(reserveImage("two", policy, IMAGE_SIZES.Story), { statusCode: 429 });
  const global = [...entries].find(([key]) => key.endsWith("images:global"))[1];
  const secondUser = [...entries].find(([key]) => key.endsWith("image:two"))[1];
  assert.equal(global.count, 60);
  assert.equal(global.neurons, 9420);
  assert.equal(secondUser.count, 20);
});

test("Reel output requires exactly three valid scene descriptions", () => {
  const scene = { text: "A short hook", imagePrompt: "Portrait photograph" };
  const content = { headline: "Discover tea", caption: "Enjoy a cup", hashtags: "#Tea", cta: "Learn more" };
  assert.equal(generatedReel.safeParse({ ...content, scenes: [scene, scene, scene] }).success, true);
  assert.equal(generatedReel.safeParse({ ...content, scenes: [scene, scene] }).success, false);
  assert.equal(generatedReel.safeParse({ ...content, scenes: [scene, scene, { ...scene, text: "x".repeat(91) }] }).success, false);
});

test("Cloudflare image response is validated and daily quota failures do not retry", async t => {
  mockQuotas(t);
  mockCloudflareCredentials(t);
  const image = Buffer.from(png, "base64");
  const params = { userId: "user", policy: { daily: 5, globalDaily: 50 },
    imagePrompt: "A professional product photo", size: IMAGE_SIZES.Story };
  const result = await generatePromoImage({ ...params, fetchImage: async (url, options) => {
    assert.match(url, /flux-2-klein-4b$/);
    assert.equal(options.body.get("prompt"), params.imagePrompt);
    assert.equal(options.body.get("width"), "864");
    assert.equal(options.body.get("height"), "1536");
    return Response.json({ success: true, result: { image: image.toString("base64") } });
  } });
  assert.equal(result.imageMimeType, "image/png");
  assert.equal(result.imageWidth, 1);
  assert.equal(result.imageHeight, 1);
  assert.deepEqual(result.image, image);
  let calls = 0;
  await assert.rejects(generatePromoImage({ ...params, fetchImage: async () => {
    calls += 1;
    return Response.json({ success: false, errors: [{ code: 3036 }] }, { status: 429 });
  } }), { statusCode: 429 });
  assert.equal(calls, 1);
  assert.throws(() => decodeGeneratedImage(Buffer.from("invalid").toString("base64")), { statusCode: 502 });
});

test("image validation rejects malformed data and detects WebP dimensions", () => {
  for (const value of [null, "", "invalid!", png + "=", Buffer.from(png, "base64").subarray(0, 32).toString("base64")]) {
    assert.throws(() => decodeGeneratedImage(value), { statusCode: 502 });
  }
  const webp = decodeGeneratedImage("UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoCAAMAAUAmJaACdLoB+AADsAD+8ut//NgVzXPv9//S4P0uD9Lg/9KQAAA=");
  assert.equal(webp.imageMimeType, "image/webp");
  assert.equal(webp.imageWidth, 2);
  assert.equal(webp.imageHeight, 3);
});

test("invalid credentials, permissions, model, request and upstream failures do not retry", async t => {
  mockQuotas(t);
  mockCloudflareCredentials(t);
  const cases = [
    [401, 10000, 503, /valid Workers AI token/],
    [403, 3041, 503, /denied model access/],
    [403, 5035, 503, /paid plan/],
    [400, 5007, 503, /model is unavailable/],
    [404, 3042, 503, /model is unavailable/],
    [410, 5028, 503, /model is unavailable/],
    [400, 3003, 502, /rejected the image request/],
    [413, 3006, 502, /rejected the image request/],
    [408, 3007, 504, /timed out/],
    [504, 0, 504, /timed out/],
    [502, 0, 503, /temporarily unavailable/],
  ];
  for (const [httpStatus, code, expectedStatus, message] of cases) {
    let calls = 0;
    await assert.rejects(generatePromoImage({
      userId: `case-${httpStatus}-${code}`, policy: { daily: 5, globalDaily: 50 },
      imagePrompt: "Tea", size: IMAGE_SIZES.Post,
      fetchImage: async () => { calls += 1; return Response.json({ success: false, errors: [{ code }] }, { status: httpStatus }); },
    }), { statusCode: expectedStatus, message });
    assert.equal(calls, 1);
  }
});

test("capacity errors retry with bounded backoff; long Retry-After pauses instead of retrying", async t => {
  const counters = mockQuotas(t);
  mockCloudflareCredentials(t);
  const waits = [];
  let calls = 0;
  const params = { userId: "busy", policy: { daily: 5, globalDaily: 50 }, imagePrompt: "Tea", size: IMAGE_SIZES.Advertisement };
  const result = await generatePromoImage({ ...params, wait: async ms => { waits.push(ms); },
    fetchImage: async () => {
      calls += 1;
      return calls === 1 ? Response.json({ success: false, errors: [{ code: 3040 }] }, { status: 429, headers: { "Retry-After": "2" } })
        : Response.json({ success: true, result: { image: png } });
    },
  });
  assert.equal(result.imageMimeType, "image/png");
  assert.deepEqual(waits, [2000]);
  assert.equal(calls, 2);
  assert.equal([...counters].find(([key]) => key.endsWith("images:global"))[1].count, 2);
  let longerCalls = 0;
  await assert.rejects(generatePromoImage({ ...params, wait: async () => assert.fail("Long retry must be deferred"),
    fetchImage: async () => {
      longerCalls += 1;
      return Response.json({ errors: [{ code: 3040 }] }, { status: 429, headers: { "Retry-After": "45" } });
    },
  }), { statusCode: 503, retryAfter: "45" });
  assert.equal(longerCalls, 1);
});

test("network timeout, malformed responses and invalid local inputs are handled without duplicate calls", async t => {
  const entries = mockQuotas(t);
  mockCloudflareCredentials(t);
  const params = { userId: "timeout", policy: { daily: 5, globalDaily: 50 }, imagePrompt: "Tea", size: IMAGE_SIZES.Story };
  await assert.rejects(generatePromoImage({ ...params, imagePrompt: "", fetchImage: async () => assert.fail("Invalid input must not call Cloudflare") }), { statusCode: 400 });
  await assert.rejects(generatePromoImage({ ...params, size: { width: 0, height: 1536 }, fetchImage: async () => assert.fail("Invalid dimensions must not call Cloudflare") }), { statusCode: 400 });
  assert.equal(entries.size, 0);
  process.env.CLOUDFLARE_API_TOKEN = "cfut_" + "x".repeat(47);
  await assert.rejects(generatePromoImage({ ...params, fetchImage: async () => assert.fail("Incomplete token must not call Cloudflare") }),
    { statusCode: 503, message: /token appears incomplete/ });
  process.env.CLOUDFLARE_API_TOKEN = "test-only";
  assert.equal(entries.size, 0);
  let calls = 0;
  await assert.rejects(generatePromoImage({ ...params, fetchImage: async () => {
    calls += 1;
    throw new DOMException("Timed out", "TimeoutError");
  } }), { statusCode: 504, message: /timed out/ });
  assert.equal(calls, 1);
  await assert.rejects(generatePromoImage({ ...params, fetchImage: async () => { throw new TypeError("Network connection failed"); } }), { statusCode: 503, message: /could not be reached/ });
  await assert.rejects(generatePromoImage({ ...params, fetchImage: async () => new Response("invalid json") }), { statusCode: 502 });
  await assert.rejects(generatePromoImage({ ...params, fetchImage: async () => Response.json({ success: true, result: { image: "broken" } }) }), { statusCode: 502 });
});

test("text generation uses Qwen priority and returns an editable prompt grounded in context", async t => {
  t.mock.method(AIRecommendationConfig, "findOneAndUpdate", async () => ({
    aiModels: [
      { id: "gemini-3.5-flash-lite", enabled: true },
      { id: "qwen2.5-coder:14b", enabled: true },
    ],
  }));
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.model, "qwen2.5-coder:14b");
    const context = JSON.parse(body.messages[1].content);
    assert.equal(context.context.campaign.name, "Test campaign");
    assert.equal(context.context.leads.total, 12);
    assert.match(body.messages[0].content, /admin instructions/);
    return Response.json({ model: body.model, choices: [{ finish_reason: "stop", message: {
      content: JSON.stringify({ prompt: "Promote this campaign to its audience." }),
    } }], usage: { total_tokens: 15 } });
  });
  const output = await generatePromoText({
    context: { campaign: { name: "Test campaign" }, leads: { total: 12 } },
    config: { type: "Post", systemPrompt: "Use clear copy.", userPrompt: "Promote {{saved_context}}." },
    policy: { claims: true, spam: true, format: true }, task: "prompt",
  });
  assert.equal(output.model, "qwen2.5-coder:14b");
  assert.equal(output.prompt, "Promote this campaign to its audience.");
  assert.equal(generatedContent.safeParse({ headline: "Headline", caption: "Copy", cta: "Learn more" }).success, false);
});

test("campaign context is owner-scoped and includes approved recommendations and aggregate lead stages", async t => {
  const userId = "aaaaaaaaaaaaaaaaaaaaaaaa";
  const campaignId = "bbbbbbbbbbbbbbbbbbbbbbbb";
  t.mock.method(Campaign, "findOne", query => {
    assert.deepEqual(query, { userId, _id: campaignId });
    return { lean: async () => ({ name: "Packaging", objective: "sales", productName: "Takeaway boxes", audience: "Restaurants" }) };
  });
  t.mock.method(BusinessProfile, "findOne", query => {
    assert.equal(query.userId, userId);
    return { lean: async () => ({ businessName: "Packaging Co" }) };
  });
  t.mock.method(AIRecommendation, "findOne", query => ({
    sort: () => ({ lean: async () => {
      assert.equal(query.userId, userId);
      assert.equal(query.campaignId, campaignId);
      return query.status === "approved" ? { status: "approved", strategy: "Target restaurants" } : null;
    } }),
  }));
  t.mock.method(Lead, "aggregate", async pipeline => {
    assert.equal(String(pipeline[0].$match.userId), userId);
    return [{ total: [{ count: 12 }], locations: [{ _id: "Karachi", count: 8 }], jobTitles: [] }];
  });
  const leadKey = createHash("sha256").update("lead").digest("hex");
  t.mock.method(BusinessLeadPipeline, "findOne", () => ({ lean: async () => ({ stages: { [leadKey]: "Contacted" } }) }));
  t.mock.method(BusinessLeadQualificationRun, "aggregate", async pipeline => {
    assert.equal(String(pipeline[0].$match.contextId), campaignId);
    return pipeline[0].$match.status === "completed"
      ? [{ _id: { status: "Qualified", decision: "Approved" }, count: 3 }]
      : [{ _id: "cccccccccccccccccccccccc", leads: [{ sourceLeadId: "lead", score: 90, lead: { email: "private@example.com" } }] }];
  });
  const context = await loadPromoContext(userId, campaignId);
  assert.equal(context.businessProfile.businessName, "Packaging Co");
  assert.equal(context.recommendation.strategy, "Target restaurants");
  assert.equal(context.leads.total, 12);
  assert.equal(context.leads.qualification[0].count, 3);
  assert.deepEqual(context.leads.pipelineStages, [{ label: "Contacted", count: 1 }]);
  assert.doesNotMatch(JSON.stringify(context), /private@example.com/);
});

test("unconfigured image provider leaves an existing text draft saved and records an actionable error", async t => {
  const oldId = process.env.CLOUDFLARE_ACCOUNT_ID;
  delete process.env.CLOUDFLARE_ACCOUNT_ID;
  t.after(() => { if (oldId !== undefined) process.env.CLOUDFLARE_ACCOUNT_ID = oldId; });
  const draft = { _id: "id", userId: "owner", campaignId: "campaign", rootId: "id",
    type: "Story", headline: "Saved copy", imagePrompt: "Product", status: "Draft",
    textState: "ready", imageState: "pending" };
  t.mock.method(PromoContent, "findOne", async query => {
    assert.equal(query.userId, "owner");
    return draft;
  });
  t.mock.method(PromoPolicy, "findOneAndUpdate", () => ({ lean: async () => ({ daily: 5, globalDaily: 50 }) }));
  t.mock.method(PromoContent, "findOneAndUpdate", async (query, update) => {
    assert.equal(query.userId, "owner");
    Object.assign(draft, update.$set);
    return draft;
  });
  t.mock.method(PromoContent, "updateOne", async (query, update) => {
    assert.equal(query.userId, "owner");
    Object.assign(draft, update.$set);
  });
  const result = await createContentImage("owner", "id");
  assert.equal(result.headline, "Saved copy");
  assert.equal(result.status, "Draft");
  assert.equal(result.imageState, "failed");
  assert.match(result.imageError, /not configured/);
});

import assert from "node:assert/strict";
import test from "node:test";
import { recommendationListQuerySchema } from "../validators/recommendation.validation.js";

process.env.MONGO_URI ??= "mongodb://127.0.0.1/test";
process.env.JWT_SECRET ??= "test-only";
process.env.GEMINI_API_KEY = "test-only";
process.env.AI_API_KEY = "test-only";
process.env.AI_BASE_URL = "https://ai.example.test/v1";

const { generateCampaignRecommendation, listUserRecommendations, removeRecommendationFromHistory } = await import("../services/recommendation.service.js");
const { assertCollectionRecommendation, listCollectionCampaigns } = await import("../services/recommendation.service.js");
const { AIRecommendation } = await import("../models/aiRecommendation.model.js");
const { Campaign } = await import("../../campaigns/campaign.model.js");
const { BusinessProfile } = await import("../../profiles/businessProfile.model.js");
const { AIRecommendationAttempt } = await import("../models/aiRecommendationAttempt.model.js");
const { AIRecommendationConfig } = await import("../models/aiRecommendationConfig.model.js");

for (const scenario of ["first response", "part retry", "fallback"]) test(`generation saves model usage after ${scenario}`, async (t) => {
  const useFallback = scenario === "fallback";
  const qwen = scenario === "first response" ? "qwen2.5-coder:14b" : "qwen2.5-coder:7b";
  const gemini = "gemini-3.5-flash-lite";
  const servedModel = useFallback ? gemini : "qwen-served-version";
  const campaignId = "123456789012345678901234";
  t.mock.method(Campaign, "findOne", async () => ({
    _id: campaignId, name: "Campaign", productName: "Coffee", objective: "Sales", audienceType: "B2B",
    targetLocations: ["Lahore"], keywords: ["coffee"],
  }));
  t.mock.method(BusinessProfile, "findOne", () => ({ lean: async () => null }));
  const sectionIds = ["audience", "channels", "budget", "schedule"];
  const sectionContent = {
    audience: { id: 'audience', items: [{ title: 'Local retailers', description: 'Coffee buyers' }] },
    channels: { id: 'channels', items: [{ title: 'Email', purpose: 'Retailer outreach' }] },
    budget: { id: 'budget', allocations: [{ label: 'Email test', purpose: 'Test buyer interest', percentage: 100 }] },
    schedule: { id: 'schedule', duration: 'One week', windows: ['Weekday mornings'] },
  };
  t.mock.method(AIRecommendationConfig, "findOneAndUpdate", async () => ({
    aiModels: [{ id: qwen, provider: "openai-compatible", enabled: true }, { id: gemini, provider: "gemini", enabled: true }],
    sections: sectionIds.map((id, order) => ({ id, order, title: id, enabled: true })),
  }));
  const completion = {
    overview: { budgetMin: 1000, budgetMax: 2000 },
    sections: sectionIds.map(id => sectionContent[id]),
    assessment: { recommendation: "Plan", rationale: "Reason", validation: "Check" },
  };
  const qwenRequests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.endsWith("/chat/completions")) {
      const request = JSON.parse(options.body);
      assert.equal(request.model, qwen);
      const { requiredOutputContract, continuedPlan, correction } = JSON.parse(request.messages[1].content);
      const ids = requiredOutputContract.sections.map(({ id }) => id);
      qwenRequests.push(ids);
      if (continuedPlan) assert.equal(continuedPlan.overview.budgetMax, 2000);
      if (correction) assert.match(correction, /schedule/);
      const omitSections = continuedPlan && (useFallback || (scenario === "part retry" && !correction));
      const sections = omitSections ? [] : ids.map(id => sectionContent[id]);
      const content = JSON.stringify(continuedPlan ? { sections } : { ...completion, sections });
      return Response.json({ model: servedModel, choices: [{ message: { content } }] });
    }
    assert.ok(useFallback);
    return Response.json({ modelVersion: gemini, candidates: [{ content: { parts: [{ text: JSON.stringify(completion) }] } }] });
  });
  const plan = t.mock.method(AIRecommendation, "create", async (data) => ({ toObject: () => ({ ...data, _id: "plan" }) }));
  const attempts = t.mock.method(AIRecommendationAttempt, "create", async () => {});

  const result = await generateCampaignRecommendation("owner", { campaignId, model: "fast", geminiModel: qwen });

  assert.equal(result.model.requestedModel, qwen);
  assert.deepEqual(qwenRequests, scenario === "first response"
    ? [["audience", "channels", "budget"], ["schedule"]]
    : [["audience", "channels", "budget"], ["schedule"], ["schedule"]]);
  assert.deepEqual(result.sections.map(({ id }) => id), sectionIds);
  assert.equal(plan.mock.calls[0].arguments[0].providerModel, servedModel);
  assert.equal(plan.mock.calls[0].arguments[0].requestedModel, qwen);
  assert.equal(attempts.mock.calls[0].arguments[0].requestedModel, qwen);
  const [attempt] = attempts.mock.calls[0].arguments;
  assert.equal(attempt.model, servedModel);
  assert.deepEqual(attempt.modelFailures?.map(({ model, reason, status, part }) => ({ model, reason, status, part })), useFallback
    ? [{ model: qwen, reason: "invalid_response", status: 200, part: 2 }]
    : undefined);
});

test("saved history lists only the account's drafts and approved plans and resolves legacy campaign names", async (t) => {
  const query = recommendationListQuerySchema.parse({ purpose: "history", page: "2", limit: "1" });
  assert.equal(recommendationListQuerySchema.safeParse({ purpose: "collection" }).success, false);
  const filter = { userId: "owner", status: { $in: ["draft", "approved"] }, hiddenFromHistoryAt: null };
  t.mock.method(AIRecommendation, "find", (received) => {
    assert.deepEqual(received, filter);
    return {
      sort: () => ({
        skip: (offset) => {
          assert.equal(offset, 1);
          return { limit: async () => [{
            toObject: () => ({ _id: "saved-id", campaignId: "old-campaign", status: "draft", provider: "gemini" }),
          }] };
        },
      }),
    };
  });
  t.mock.method(AIRecommendation, "countDocuments", async (received) => {
    assert.deepEqual(received, filter);
    return 2;
  });
  t.mock.method(Campaign, "find", (received) => {
    assert.deepEqual(received, { userId: "owner", _id: { $in: ["old-campaign"] } });
    return { select: () => ({ lean: async () => [{ _id: "old-campaign", name: "Saved campaign" }] }) };
  });

  const history = await listUserRecommendations("owner", query);
  assert.equal(history.pages, 2);
  assert.equal(history.recommendations[0].campaignName, "Saved campaign");
  assert.equal(history.recommendations[0].reviewStatus, "draft");
});

test("history deletion only hides an owned saved recommendation", async (t) => {
  t.mock.method(AIRecommendation, "updateOne", async (filter, update) => {
    assert.deepEqual(filter, {
      _id: "saved-id", userId: "owner", status: { $in: ["draft", "approved"] }, hiddenFromHistoryAt: null,
    });
    assert.ok(update.$set.hiddenFromHistoryAt instanceof Date);
    return { matchedCount: 1 };
  });
  await removeRecommendationFromHistory("owner", "saved-id");
  AIRecommendation.updateOne.mock.restore();
  t.mock.method(AIRecommendation, "updateOne", async () => ({ matchedCount: 0 }));
  await assert.rejects(removeRecommendationFromHistory("other-user", "saved-id"), { statusCode: 404 });
});

test("collection includes campaigns with owned approved plans visible in saved history", async (t) => {
  const filter = { userId: "owner", status: "approved", hiddenFromHistoryAt: null };
  const overview = { audience: "Local retailers", targetLocations: "Lahore" };
  const sections = [{ id: "leadSignals", businessSearchTerms: ["retail stores"] }];
  t.mock.method(AIRecommendation, "find", (query) => {
    assert.deepEqual(query, filter);
    return { select: () => ({ sort: (order) => {
      assert.deepEqual(order, { createdAt: -1, _id: -1 });
      return { lean: async () => [
        { campaignId: "campaign", overview, sections },
        { campaignId: "campaign", overview: { audience: "Previous audience" } },
      ] };
    } }) };
  });
  t.mock.method(Campaign, "find", (query) => {
    assert.deepEqual(query, { userId: "owner", _id: { $in: ["campaign"] } });
    return { select: () => ({ sort: () => ({ lean: async () => [{ _id: "campaign", name: "Approved campaign" }] }) }) };
  });
  t.mock.method(AIRecommendation, "exists", async (query) => {
    assert.deepEqual(query, { ...filter, campaignId: "campaign" });
    return null;
  });
  assert.deepEqual(await listCollectionCampaigns("owner"), [{
    id: "campaign",
    name: "Approved campaign",
    recommendation: { overview, sections, targetAudience: undefined, keywords: undefined },
  }]);
  await assert.rejects(assertCollectionRecommendation("owner", "campaign"), { statusCode: 400 });
});

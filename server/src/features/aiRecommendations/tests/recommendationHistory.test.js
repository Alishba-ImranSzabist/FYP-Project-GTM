import assert from "node:assert/strict";
import test from "node:test";
import { recommendationListQuerySchema } from "../validators/recommendation.validation.js";

process.env.MONGO_URI ??= "mongodb://127.0.0.1/test";
process.env.JWT_SECRET ??= "test-only";

const { listUserRecommendations, removeRecommendationFromHistory } = await import("../services/recommendation.service.js");
const { assertCollectionRecommendation, listCollectionCampaigns } = await import("../services/recommendation.service.js");
const { AIRecommendation } = await import("../models/aiRecommendation.model.js");
const { Campaign } = await import("../../campaigns/campaign.model.js");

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

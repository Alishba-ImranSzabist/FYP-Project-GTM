import assert from "node:assert/strict";
import test from "node:test";
import { updateGeminiModelsSchema } from "../validators/geminiModels.validation.js";
import { generateRecommendationSchema } from "../validators/recommendation.validation.js";

process.env.MONGO_URI ??= "mongodb://127.0.0.1/test";
process.env.JWT_SECRET ??= "test-only";
process.env.GEMINI_API_KEY = "test-only";
process.env.AI_REQUEST_TIMEOUT_MS = "300";

const { generateWithSelectedProvider, selectGeminiModels } = await import("../services/providers/aiProvider.service.js");
const { AIRecommendationConfig } = await import("../models/aiRecommendationConfig.model.js");
const { getGeminiModels, updateGeminiModels } = await import("../services/admin/geminiModels.service.js");

const primary = { id: "gemini-primary", enabled: true };
const backup = { id: "gemini-backup", enabled: true };
const disabled = { id: "gemini-disabled", enabled: false };
const request = { campaignId: "123456789012345678901234" };

test("model settings and generation validate IDs and retain the legacy default", () => {
  assert.equal(generateRecommendationSchema.parse(request).geminiModel, "auto");
  assert.equal(generateRecommendationSchema.parse(request).model, "fast");
  assert.equal(generateRecommendationSchema.safeParse({ ...request, geminiModel: "models/gemini-custom" }).success, false);
  for (const models of [[], [disabled], [primary, primary], [{ ...primary, enabled: "true" }]]) {
    assert.equal(updateGeminiModelsSchema.safeParse({ expectedVersion: 1, models }).success, false);
  }
  assert.equal(updateGeminiModelsSchema.safeParse({ expectedVersion: 1, models: [primary, backup] }).success, true);
  assert.deepEqual(selectGeminiModels([backup, disabled, primary]), [backup.id, primary.id]);
  assert.deepEqual(selectGeminiModels([primary, backup], backup.id), [backup.id]);
  assert.throws(() => selectGeminiModels([primary, disabled], disabled.id), { statusCode: 400 });
});

function mockGemini(t, responses) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push(url.split("/").at(-1).split(":")[0]);
    const response = responses.shift();
    if (response === "timeout") {
      await new Promise((_, reject) => {
        options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
        setTimeout(() => reject(new Error("Abort signal did not fire")), 250);
      });
    }
    if (typeof response === "number") return Response.json({ error: {} }, { status: response });
    if (response === "project-quota") {
      return Response.json({ error: { details: [{ reason: "SPEND_CAP_EXCEEDED" }] } }, { status: 429 });
    }
    return Response.json({ modelVersion: "gemini-served", candidates: [{
      finishReason: "STOP",
      content: { parts: [{ text: "{}" }] },
    }] });
  });
  return calls;
}

function generate(...models) {
  return generateWithSelectedProvider({ modelKey: "fast", models, systemPrompt: "System", userPrompt: "Campaign" });
}

test("overload and timeout fall through in order and report the serving model", async (t) => {
  const calls = mockGemini(t, [503, "timeout", "success", "success"]);
  const result = await generate("gemini-overloaded", "gemini-slow", backup.id);
  assert.equal(result.providerModel, "gemini-served");
  assert.deepEqual(calls, ["gemini-overloaded", "gemini-slow", backup.id]);
  await generate("gemini-overloaded", backup.id);
  assert.equal(calls.at(-1), backup.id);
  assert.equal(calls.length, 4);
});

test("manual selection and shared credential errors do not switch models", async (t) => {
  const calls = mockGemini(t, [404, 403, 429]);
  await assert.rejects(generate("gemini-manual"), { providerStatus: 404 });
  await assert.rejects(generate("gemini-credentials", backup.id), { providerStatus: 403 });
  await assert.rejects(generate("gemini-quota"), { statusCode: 429 });
  assert.deepEqual(calls, ["gemini-manual", "gemini-credentials", "gemini-quota"]);
});

test("Automatic can bypass a retired model and returns an error if every model fails", async (t) => {
  const calls = mockGemini(t, [404, 503]);
  await assert.rejects(generate("gemini-retired", "gemini-unavailable"), {
    statusCode: 503,
    providerModel: "gemini-unavailable",
  });
  assert.deepEqual(calls, ["gemini-retired", "gemini-unavailable"]);
});

test("Automatic uses the remaining default model after rate limiting", async (t) => {
  const models = selectGeminiModels(getGeminiModels({}));
  assert.deepEqual(models, ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]);
  const calls = mockGemini(t, [429, "success"]);
  assert.equal((await generate(...models)).providerModel, "gemini-served");
  assert.deepEqual(calls, models);
});

test("A shared project quota stops fallback and suppresses another immediate request", async (t) => {
  const calls = mockGemini(t, ["project-quota"]);
  await assert.rejects(generate("gemini-project-primary", backup.id), { statusCode: 429 });
  await assert.rejects(generate(backup.id), { statusCode: 429 });
  assert.deepEqual(calls, ["gemini-project-primary"]);
});

test("admin writes validate newly enabled models and guard against stale updates", async (t) => {
  const current = { _id: "config", version: 2, geminiModels: [primary] };
  const updates = t.mock.method(AIRecommendationConfig, "findOneAndUpdate", async (filter, update) => {
    if (filter.key) return current;
    assert.deepEqual(filter, { _id: current._id, version: 2 });
    return { ...current, version: 3, geminiModels: update.$set.geminiModels };
  });
  const lookup = t.mock.method(globalThis, "fetch", async (url) => url.endsWith(backup.id)
    ? Response.json({ supportedGenerationMethods: ["generateContent"] })
    : Response.json({}, { status: 404 }));

  await assert.rejects(updateGeminiModels("admin", { models: [primary], expectedVersion: 1 }), { statusCode: 409 });
  assert.equal(lookup.mock.callCount(), 0);
  await assert.rejects(updateGeminiModels("admin", { models: [disabled, primary, { ...backup, id: "gemini-missing" }], expectedVersion: 2 }), { statusCode: 400 });
  assert.equal(updates.mock.callCount(), 2);
  const result = await updateGeminiModels("admin", { models: [backup, primary], expectedVersion: 2 });
  assert.equal(result.model, backup.id);
  assert.equal(result.version, 3);
});

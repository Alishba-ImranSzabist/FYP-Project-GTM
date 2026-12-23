import assert from "node:assert/strict";
import test from "node:test";
import { updateGeminiModelsSchema } from "../validators/geminiModels.validation.js";
import { generateRecommendationSchema } from "../validators/recommendation.validation.js";
import { SUPPORTED_AI_MODELS } from "../constants/recommendation.constants.js";

process.env.MONGO_URI ??= "mongodb://127.0.0.1/test";
process.env.JWT_SECRET ??= "test-only";
process.env.GEMINI_API_KEY = "test-only";
process.env.AI_API_KEY = "test-only";
process.env.AI_BASE_URL = "https://ai.example.test/v1";
process.env.AI_REQUEST_TIMEOUT_MS = "300";
process.env.AI_QWEN_TIMEOUT_MS = "550";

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
  const catalog = SUPPORTED_AI_MODELS.map(({ id, provider }) => ({ id, provider, enabled: true }));
  assert.equal(updateGeminiModelsSchema.safeParse({ expectedVersion: 1, models: catalog }).success, true);
  assert.equal(generateRecommendationSchema.parse({ ...request, geminiModel: catalog[1].id }).geminiModel, catalog[1].id);
  assert.deepEqual(selectGeminiModels([backup, disabled, primary]), [backup.id, primary.id]);
  assert.deepEqual(selectGeminiModels([primary, backup], backup.id), [backup.id, primary.id]);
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

test("Qwen 14B is tried first and the result identifies the model that served it", async (t) => {
  const gemini = SUPPORTED_AI_MODELS[0].id;
  const qwen = SUPPORTED_AI_MODELS[1].id;
  const models = selectGeminiModels([gemini, qwen].map((id) => ({ id, enabled: true })), qwen);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.endsWith("/chat/completions")) {
      calls.push(JSON.parse(options.body).model);
      if (calls.length > 1) return Response.json({}, { status: 503 });
      return Response.json({ model: qwen, choices: [{ message: { content: "{}" } }] });
    }
    calls.push(gemini);
    return Response.json({ modelVersion: gemini, candidates: [{ content: { parts: [{ text: "{}" }] } }] });
  });

  assert.equal((await generate(...models)).providerModel, qwen);
  assert.equal((await generate(...models)).providerModel, gemini);
  assert.deepEqual(calls, [qwen, qwen, gemini]);
});

test("Qwen 7B has its own timeout and Gemini still gets time after it expires", async (t) => {
  const qwen = "qwen2.5-coder:7b";
  const gemini = "gemini-after-qwen";
  const failures = [];
  const requests = t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.endsWith("/chat/completions")) {
      assert.deepEqual(JSON.parse(options.body).response_format, { type: "json_object" });
      return new Response(new ReadableStream({
        start(stream) {
          options.signal.addEventListener("abort", () => stream.error(options.signal.reason), { once: true });
        },
      }));
    }
    return Response.json({ modelVersion: gemini, candidates: [{ content: { parts: [{ text: "{}" }] } }] });
  });
  const keepAlive = setTimeout(() => {}, 2000);
  try {
    const result = await generateWithSelectedProvider({ modelKey: "fast", models: [qwen, gemini],
      systemPrompt: "Return JSON", userPrompt: "Campaign", onModelFailure: (failure) => failures.push(failure) });
    assert.equal(result.providerModel, gemini);
    assert.equal(requests.mock.callCount(), 2);
    assert.equal(failures[0].reason, "timeout");
    assert.equal(failures[0].status, 504);
    assert.ok(failures[0].durationMs >= 500);
  } finally {
    clearTimeout(keepAlive);
  }
});

test("Qwen collects streamed JSON and usage before validating the response", async (t) => {
  const { generateWithOpenAICompatible } = await import("../services/providers/openAICompatible.service.js");
  const model = "qwen2.5-coder:7b";
  const stream = new ReadableStream({ start(controller) {
    const encoder = new TextEncoder();
    const events = [
      { model, choices: [{ delta: { content: '{"ok":' } }] },
      { choices: [{ delta: { content: "true}" }, finish_reason: "stop" }] },
      { usage: { total_tokens: 42 }, choices: [] },
    ].map((event) => `data: ${JSON.stringify(event)}\r\n\r\n`).join("");
    controller.enqueue(encoder.encode(events.slice(0, 12)));
    controller.enqueue(encoder.encode(events.slice(12) + "data: [DONE]\r\n\r\n"));
    controller.close();
  } });
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    assert.equal(JSON.parse(options.body).stream, true);
    return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
  });
  const result = await generateWithOpenAICompatible({ providerModel: model, timeoutMs: 500,
    systemPrompt: "Return JSON", userPrompt: "Campaign" });
  assert.deepEqual(JSON.parse(result.text), { ok: true });
  assert.equal(result.totalTokens, 42);
});

test("overload and timeout fall through in order and report the serving model", async (t) => {
  const calls = mockGemini(t, [503, "timeout", "success", "success"]);
  const result = await generate("gemini-overloaded", "gemini-slow", backup.id);
  assert.equal(result.providerModel, "gemini-served");
  assert.deepEqual(calls, ["gemini-overloaded", "gemini-slow", backup.id]);
  await generate("gemini-overloaded", backup.id);
  assert.equal(calls.at(-1), backup.id);
  assert.equal(calls.length, 4);
});

test("single-model requests report the chosen model's provider error", async (t) => {
  const calls = mockGemini(t, [404, 403]);
  await assert.rejects(generate("gemini-manual"), { providerStatus: 404 });
  await assert.rejects(generate("gemini-credentials"), { providerStatus: 403 });
  assert.deepEqual(calls, ["gemini-manual", "gemini-credentials"]);
});

test("Automatic can bypass a retired model and returns an error if every model fails", async (t) => {
  const calls = mockGemini(t, [404, 503]);
  await assert.rejects(generate("gemini-retired", "gemini-unavailable"), {
    statusCode: 503,
    providerModel: "gemini-unavailable",
  });
  assert.deepEqual(calls, ["gemini-retired", "gemini-unavailable"]);
});

test("Automatic uses the remaining enabled Gemini model after rate limiting", async (t) => {
  const models = selectGeminiModels(getGeminiModels({ aiModels: SUPPORTED_AI_MODELS
    .map((model) => ({ ...model, enabled: model.provider === "gemini" })) }));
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
    return { _id: current._id, version: 3, aiModels: update.$set.aiModels };
  });
  const lookup = t.mock.method(globalThis, "fetch", async (url) => url.endsWith(backup.id)
    ? Response.json({ supportedGenerationMethods: ["generateContent"] })
    : Response.json({}, { status: 404 }));

  await assert.rejects(updateGeminiModels("admin", { models: [primary], expectedVersion: 1 }), { statusCode: 409 });
  assert.equal(lookup.mock.callCount(), 0);
  await assert.rejects(updateGeminiModels("admin", { models: [primary, { ...backup, id: "gemini-missing", provider: "gemini" }], expectedVersion: 2 }), { statusCode: 400 });
  assert.equal(updates.mock.callCount(), 2);
  const result = await updateGeminiModels("admin", { models: [backup, primary].map((model) => ({ ...model, provider: "gemini" })), expectedVersion: 2 });
  assert.equal(result.model, backup.id);
  assert.equal(result.version, 3);
});

test("Qwen tunnel outage skips both models until the shared server cooldown expires", async (t) => {
  const firstQwen = "qwen2.5-coder:14b";
  const secondQwen = "qwen2.5-coder:7b";
  const gemini = "gemini-after-tunnel-outage";
  let now = Date.now() + 120_000;
  t.mock.method(Date, "now", () => now);
  const calls = [];
  const failures = [];
  let recovered = false;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.endsWith("/chat/completions")) {
      const model = JSON.parse(options.body).model;
      calls.push(model);
      if (recovered) return Response.json({ model, choices: [{ message: { content: "{}" } }] });
      return new Response("<title>1033: Cloudflare Tunnel error</title>", {
        status: 530,
        headers: { "Content-Type": "text/html", "Retry-After": "30" },
      });
    }
    calls.push(gemini);
    return Response.json({ modelVersion: gemini, candidates: [{ content: { parts: [{ text: "{}" }] } }] });
  });
  const options = { modelKey: "fast", models: [firstQwen, secondQwen, gemini],
    systemPrompt: "Return JSON", userPrompt: "Campaign", onModelFailure: failure => failures.push(failure) };

  assert.equal((await generateWithSelectedProvider(options)).providerModel, gemini);
  assert.deepEqual(calls, [firstQwen, gemini]);
  assert.equal(failures[0].status, 530);
  assert.equal(failures[0].reason, "connection");
  assert.equal(failures[1].reason, "provider_cooldown");

  await assert.rejects(generate(firstQwen, secondQwen), {
    statusCode: 503, providerStatus: 530, fallbackReason: "connection", retryAfter: "30",
  });
  assert.equal((await generateWithSelectedProvider(options)).providerModel, gemini);
  assert.deepEqual(calls, [firstQwen, gemini, gemini]);

  now += 30_001;
  recovered = true;
  assert.equal((await generateWithSelectedProvider(options)).providerModel, firstQwen);
  assert.equal(calls.at(-1), firstQwen);
});

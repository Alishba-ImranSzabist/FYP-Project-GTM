import assert from "node:assert/strict";
import test from "node:test";

process.env.MONGO_URI = "mongodb://127.0.0.1/test";
process.env.JWT_SECRET = "test-only";
process.env.GEMINI_API_KEY = "test-only";
process.env.AI_API_KEY = "test-only";
process.env.AI_BASE_URL = "https://ai.example.test/v1";

const { createQualificationRun } = await import("./leadQualification.service.js");
const { BusinessLeadQualificationRun, LeadQualificationConfig, ServiceLeadQualificationRun } = await import("./leadQualification.models.js");
const { OpportunityScan } = await import("../opportunities/opportunity.models.js");
const { ServiceListing } = await import("../serviceListings/serviceListing.model.js");
const { AIRecommendationConfig } = await import("../aiRecommendations/models/aiRecommendationConfig.model.js");
const { AIRecommendation } = await import("../aiRecommendations/models/aiRecommendation.model.js");
const { Campaign } = await import("../campaigns/campaign.model.js");
const { DataCollectionJob, Lead } = await import("../dataEnrichment/dataEnrichment.models.js");

function mockRunStorage(t, Run) {
  let pending;
  t.mock.method(Run, "updateMany", async () => ({}));
  t.mock.method(Run, "create", async (data) => (pending = { ...data, _id: "qualification" }));
  return t.mock.method(Run, "findOneAndUpdate", async (_filter, update) => ({ ...pending, ...update.$set }));
}

test("qualification records the selected model and the model that scored each lead", async (t) => {
  const runId = "123456789012345678901234";
  const qwen = "qwen2.5-coder:14b";
  const gemini = "gemini-3.5-flash-lite";
  const savedLeads = [
    { id: "first", name: "First opportunity", saved: true },
    { id: "second", name: "Second opportunity", saved: true },
  ];
  const calls = [];
  t.mock.method(LeadQualificationConfig, "findOneAndUpdate", () => ({
    lean: async () => ({ enabled: true, service: [20, 20, 20, 20, 20], version: 1 }),
  }));
  t.mock.method(AIRecommendationConfig, "findOneAndUpdate", async () => ({
    aiModels: [{ id: gemini, provider: "gemini", enabled: true }, { id: qwen, provider: "openai-compatible", enabled: true }],
  }));
  t.mock.method(OpportunityScan, "findOne", () => ({ lean: async () => ({ _id: runId, serviceId: "service", results: savedLeads }) }));
  t.mock.method(ServiceListing, "findOne", () => ({ lean: async () => ({ name: "Photography" }) }));
  const criteria = ["Service fit", "Client fit", "Service demand", "Location relevance", "Contact completeness"];
  const assessment = JSON.stringify({ criteria: criteria.map((criterion) => ({ criterion, rating: 80, evidence: "Evidence" })), rationale: "Fit" });
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const request = JSON.parse(options.body);
    if (url.endsWith("/chat/completions")) {
      const { lead } = JSON.parse(request.messages[1].content);
      calls.push([lead.id, request.model]);
      return Response.json({ model: qwen, choices: [{ message: { content: lead.id === "first" ? assessment : "{}" } }] });
    }
    return Response.json({ modelVersion: gemini, candidates: [{ content: { parts: [{ text: assessment }] } }] });
  });
  mockRunStorage(t, ServiceLeadQualificationRun);

  const run = await createQualificationRun("owner", "Service", { runId, leadIds: ["first", "second"], model: qwen });

  assert.equal(run.model, qwen);
  assert.deepEqual(Object.fromEntries(calls), { first: qwen, second: qwen });
  assert.deepEqual(Object.fromEntries(run.leads.map((lead) => [lead.id, lead.providerModel])), { first: qwen, second: gemini });
});

test("Business Automatic prefers the model selected for its approved recommendation", async (t) => {
  const runId = "123456789012345678901234";
  const leadId = "123456789012345678901235";
  const qwen = "qwen2.5-coder:14b";
  const gemini = "gemini-3.5-flash-lite";
  t.mock.method(LeadQualificationConfig, "findOneAndUpdate", () => ({
    lean: async () => ({ enabled: true, business: [20, 20, 20, 20, 20], version: 1 }),
  }));
  t.mock.method(AIRecommendationConfig, "findOneAndUpdate", async () => ({
    aiModels: [{ id: gemini, provider: "gemini", enabled: true }, { id: qwen, provider: "openai-compatible", enabled: true }],
  }));
  t.mock.method(DataCollectionJob, "findOne", () => ({ lean: async () => ({ _id: runId, campaignId: "campaign" }) }));
  t.mock.method(Campaign, "findOne", () => ({ lean: async () => ({ _id: "campaign", name: "Laundry" }) }));
  t.mock.method(AIRecommendation, "findOne", () => ({ sort: () => ({ lean: async () => ({ requestedModel: qwen, providerModel: gemini }) }) }));
  t.mock.method(Lead, "find", () => ({ lean: async () => [{ _id: leadId, name: "First lead" }] }));
  mockRunStorage(t, BusinessLeadQualificationRun);

  const criteria = ["Campaign fit", "Audience fit", "Purchase intent", "Location relevance", "Contact completeness"];
  const assessment = JSON.stringify({ criteria: criteria.map((criterion) => ({ criterion, rating: 80, evidence: "Evidence" })), rationale: "Fit" });
  const requests = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.ok(url.endsWith("/chat/completions"));
    assert.equal(JSON.parse(options.body).model, qwen);
    return Response.json({ model: qwen, choices: [{ message: { content: assessment } }] });
  });

  const run = await createQualificationRun("owner", "Business", { runId, leadIds: [leadId], model: "auto" });
  assert.equal(run.providerModel, qwen);
  assert.equal(requests.mock.callCount(), 1);
});

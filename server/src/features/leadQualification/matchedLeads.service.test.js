import assert from "node:assert/strict";
import { test } from "node:test";
import { Types } from "mongoose";
import { BusinessLeadPipeline, BusinessLeadQualificationRun, ServiceLeadQualificationRun, ServiceMatchedLeadStages } from "./leadQualification.models.js";
import { decideBusinessPipelineLeads, decideMatchedLeads, listBusinessPipelineLeads, listMatchedLeads } from "./matchedLeads.service.js";
test("qualification history and pipeline data use separate collections for each role", () => {
  assert.notEqual(BusinessLeadQualificationRun.collection.name, ServiceLeadQualificationRun.collection.name);
  assert.notEqual(BusinessLeadPipeline.collection.name, ServiceMatchedLeadStages.collection.name);
});

for (const { role, Run, Pipeline, scopeKey, list, decide } of [
  { role: "Service", Run: ServiceLeadQualificationRun, Pipeline: ServiceMatchedLeadStages, scopeKey: "serviceId",
    list: listMatchedLeads, decide: decideMatchedLeads },
  { role: "Business", Run: BusinessLeadQualificationRun, Pipeline: BusinessLeadPipeline, scopeKey: "campaignId",
    list: listBusinessPipelineLeads, decide: decideBusinessPipelineLeads },
]) test(`${role} save, stage edits, discard, and new approval stay scoped to the approved run`, async (context) => {
  const userId = new Types.ObjectId();
  const contextId = new Types.ObjectId();
  const approved = { sourceLeadId: "source-lead", lead: { name: "Example lead" }, score: 75 };
  const runs = [{ _id: new Types.ObjectId(), leads: [approved] }];
  let record;
  let writes = 0;
  context.mock.method(Run, "aggregate", async ([{ $match }]) => {
    assert.equal(String($match.userId), String(userId));
    assert.equal(String($match.contextId), String(contextId));
    assert.equal($match.role, role);
    return runs;
  });
  context.mock.method(Pipeline.collection, "findOne", async (filter) => {
    assert.equal(String(filter[scopeKey]), String(contextId));
    return record;
  });
  context.mock.method(Pipeline.collection, "updateOne", async (filter, update) => {
    assert.equal(String(filter.userId), String(userId));
    assert.equal(String(filter[scopeKey]), String(contextId));
    if (record?.revision !== undefined) assert.equal(filter.revision, record.revision);
    record ??= { revision: 0, stages: {}, decisions: {} };
    for (const [path, value] of Object.entries(update.$set)) {
      const [field, key] = path.split(".");
      if (key) record[field][key] = value;
    }
    for (const path of Object.keys(update.$unset ?? {})) delete record.stages[path.split(".")[1]];
    record.revision += update.$inc.revision;
    writes++;
    return { matchedCount: 1 };
  });

  const [pending] = await list(userId, contextId);
  assert.equal(pending.state, "Pending");
  assert.equal(writes, 0);
  const item = { key: pending.key, runId: pending.runId, expectedState: "Pending" };
  const save = { decision: "Saved", items: [item], expectedRevision: 0 };
  const { leads: [saved], revision } = await decide(userId, contextId, save, { [pending.key]: "Responded" });
  assert.equal(revision, 1);
  assert.equal(saved.state, "Saved");
  assert.equal(saved.stage, "Responded");
  assert.ok(saved.decidedAt);
  await decide(userId, contextId, save, { [pending.key]: "Responded" });
  assert.equal(writes, 1);

  await assert.rejects(decide(userId, contextId, { decision: "Saved", items: [], expectedRevision: 0 }, { [pending.key]: "Lost" }), { statusCode: 409 });
  assert.equal(writes, 1);
  const { leads: [contacted] } = await decide(userId, contextId, { decision: "Saved", items: [], expectedRevision: revision }, { [pending.key]: "Contacted" });
  assert.equal(contacted.stage, "Contacted");
  const { leads: [retried] } = await decide(userId, contextId, save, { [pending.key]: "Responded" });
  assert.equal(retried.stage, "Contacted");

  runs.unshift({ _id: new Types.ObjectId(), leads: [{ ...approved, score: 88, lead: { name: "Updated lead" } }] });
  const [updated] = await list(userId, contextId);
  assert.equal(updated.name, "Updated lead");
  assert.equal(updated.score, 88);
  assert.equal(updated.state, "Saved");
  assert.equal(updated.stage, "Contacted");
  assert.equal(updated.runId, saved.runId);
  runs.shift();

  const discard = { decision: "Discarded", items: [{ ...item, expectedState: "Saved" }] };
  const { leads: [discarded] } = await decide(userId, contextId, discard);
  assert.equal(discarded.state, "Discarded");
  assert.equal(record.stages[pending.key], undefined);

  runs.unshift({ _id: new Types.ObjectId(), leads: [approved] });
  const leads = await list(userId, contextId);
  assert.deepEqual(leads.map(({ state }) => state), ["Pending", "Discarded"]);
  await assert.rejects(decide(userId, contextId, save), { statusCode: 409 });
});

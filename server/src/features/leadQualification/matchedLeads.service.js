import { createHash } from "node:crypto";
import { Types } from "mongoose";
import { ApiError } from "../../utils/ApiError.js";
import { Campaign } from "../campaigns/campaign.model.js";
import { ServiceListing } from "../serviceListings/serviceListing.model.js";
import { BusinessLeadPipeline, BusinessLeadQualificationRun, ServiceLeadQualificationRun, ServiceMatchedLeadStages } from "./leadQualification.models.js";
import { QUALIFIED_MIN_SCORE } from "./qualificationPolicy.js";

const servicePipeline = { role: "Service", Run: ServiceLeadQualificationRun, Context: ServiceListing,
  Pipeline: ServiceMatchedLeadStages, contextField: "serviceId", contextLabel: "service", title: "Matched Leads" };
const businessPipeline = { role: "Business", Run: BusinessLeadQualificationRun, Context: Campaign,
  Pipeline: BusinessLeadPipeline, contextField: "campaignId", contextLabel: "campaign", title: "Lead Pipeline" };

function approvedScope(userId, role) {
  return { userId: new Types.ObjectId(userId), role,
    leads: { $elemMatch: { decision: "Approved", score: { $gte: QUALIFIED_MIN_SCORE } } } };
}

async function listPipelineContexts({ Context, Run, role }, userId) {
  const [contexts, approved] = await Promise.all([
    Context.find({ userId, name: { $nin: ["", null] } }).select("name").sort({ name: 1, _id: 1 }).lean(),
    Run.aggregate([
      { $match: approvedScope(userId, role) },
      { $unwind: "$leads" },
      { $match: { "leads.decision": "Approved", "leads.score": { $gte: QUALIFIED_MIN_SCORE } } },
      { $sort: { createdAt: -1, _id: -1 } },
      { $group: { _id: "$contextId", name: { $first: "$title" }, uniqueLeads: { $addToSet: "$leads.sourceLeadId" } } },
      { $project: { name: 1, approvedCount: { $size: "$uniqueLeads" } } },
    ]),
  ]);
  const byId = new Map(approved.map(({ _id, name, approvedCount }) => [String(_id), { id: String(_id), name, approvedCount }]));
  for (const { _id, name } of contexts) {
    const id = String(_id);
    byId.set(id, { id, name, approvedCount: byId.get(id)?.approvedCount || 0 });
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function approvedRuns({ Run, role }, userId, contextId) {
  return Run.aggregate([
    { $match: { ...approvedScope(userId, role), contextId: new Types.ObjectId(contextId) } },
    { $sort: { createdAt: -1, _id: -1 } },
    { $project: { leads: { $filter: { input: "$leads", as: "lead", cond: { $and: [
      { $eq: ["$$lead.decision", "Approved"] }, { $gte: ["$$lead.score", QUALIFIED_MIN_SCORE] },
    ] } } } } },
  ]);
}

const entryKey = (key, runId) => `${key}_${runId}`;

async function loadPipeline(config, userId, contextId) {
  const [saved, runs] = await Promise.all([
    config.Pipeline.findOne({ userId, [config.contextField]: contextId }).lean(),
    approvedRuns(config, userId, contextId),
  ]);
  if (!runs.length && !await config.Context.exists({ _id: contextId, userId })) {
    throw ApiError.notFound(`${config.contextLabel === "service" ? "Service" : "Campaign"} not found.`);
  }
  const latest = new Map();
  const discarded = [];
  const kept = new Map();
  for (const run of runs) {
    const runId = String(run._id);
    for (const { sourceLeadId, lead, score } of run.leads) {
      const key = createHash("sha256").update(sourceLeadId).digest("hex");
      const decision = saved?.decisions?.[entryKey(key, runId)];
      const stage = saved?.stages?.[key];
      const state = decision?.state ?? (stage && !latest.has(key) ? "Saved" : "Pending");
      const match = { ...lead, id: sourceLeadId, key, score, runId, state, stage: stage ?? "Qualified", decidedAt: decision?.decidedAt ?? null };
      if (state === "Discarded") discarded.push(match);
      if (!latest.has(key)) latest.set(key, match);
      if (decision?.state === "Saved" && !kept.has(key)) kept.set(key, match);
    }
  }
  for (const [key, savedLead] of kept) {
    const latestLead = latest.get(key);
    latest.set(key, latestLead.state === "Discarded" ? savedLead : {
      ...latestLead, runId: savedLead.runId, state: savedLead.state, decidedAt: savedLead.decidedAt,
    });
  }
  const leads = [...[...latest.values()].filter((lead) => lead.state !== "Discarded"), ...discarded];
  return { leads: leads.sort((a, b) => b.score - a.score), latest, saved };
}

const pipelineState = ({ leads, saved }) => ({ leads, revision: saved?.revision ?? 0 });

async function decidePipeline(config, userId, contextId, selection, stages = {}) {
  const scope = { userId, [config.contextField]: contextId };
  const { leads, latest, saved } = await loadPipeline(config, userId, contextId);
  const byEntry = new Map(leads.map((lead) => [entryKey(lead.key, lead.runId), lead]));
  const now = new Date();
  const changes = {};
  const removedStages = {};
  const newlySaved = new Set();
  const alreadySaved = new Set();
  for (const { key, runId, expectedState } of selection.items) {
    const entry = entryKey(key, runId);
    const lead = byEntry.get(entry);
    if (!lead || ![expectedState, selection.decision].includes(lead.state)) {
      throw ApiError.conflict(`Some leads changed. Reload the ${config.contextLabel} and try again.`);
    }
    if (lead.state !== selection.decision) {
      changes[`decisions.${entry}`] = { state: selection.decision, decidedAt: now };
      if (selection.decision === "Discarded" && saved?.stages?.[key]) removedStages[`stages.${key}`] = "";
      if (selection.decision === "Saved") newlySaved.add(key);
    } else if (selection.decision === "Saved") {
      alreadySaved.add(key);
    }
  }
  for (const [key, stage] of Object.entries(stages)) {
    if (alreadySaved.has(key)) continue;
    if (latest.get(key)?.state !== "Saved" && !newlySaved.has(key)) {
      throw ApiError.conflict("Save a lead to update its outreach stage.");
    }
    if (latest.get(key)?.stage !== stage || newlySaved.has(key)) changes[`stages.${key}`] = stage;
  }
  if (!Object.keys(changes).length) return pipelineState({ leads, saved });
  if (selection.expectedRevision !== undefined && selection.expectedRevision !== (saved?.revision ?? 0)) {
    throw ApiError.conflict(`${config.title} changed in another session. Reload and try again.`);
  }

  const filter = { ...scope, revision: saved?.revision ?? { $exists: false } };
  const update = { $set: changes, $inc: { revision: 1 } };
  if (Object.keys(removedStages).length) update.$unset = removedStages;
  try {
    const result = await config.Pipeline.updateOne(filter, update,
      { upsert: !saved, runValidators: true });
    if (!result.matchedCount && !result.upsertedCount) {
      throw ApiError.conflict(`${config.title} changed in another session. Reload and try again.`);
    }
  } catch (error) {
    if (error.code !== 11000) throw error;
    throw ApiError.conflict(`${config.title} changed in another session. Reload and try again.`);
  }
  return pipelineState(await loadPipeline(config, userId, contextId));
}

export const listMatchedLeadServices = (userId) => listPipelineContexts(servicePipeline, userId);
export const getMatchedLeadPipeline = async (userId, serviceId) => pipelineState(await loadPipeline(servicePipeline, userId, serviceId));
export const listMatchedLeads = async (userId, serviceId) => (await getMatchedLeadPipeline(userId, serviceId)).leads;
export const decideMatchedLeads = (userId, serviceId, selection, stages) => decidePipeline(servicePipeline, userId, serviceId, selection, stages);

export const listLeadPipelineCampaigns = (userId) => listPipelineContexts(businessPipeline, userId);
export const getBusinessLeadPipeline = async (userId, campaignId) => pipelineState(await loadPipeline(businessPipeline, userId, campaignId));
export const listBusinessPipelineLeads = async (userId, campaignId) => (await getBusinessLeadPipeline(userId, campaignId)).leads;
export const decideBusinessPipelineLeads = (userId, campaignId, selection, stages) => decidePipeline(businessPipeline, userId, campaignId, selection, stages);

export async function saveMatchedLeadStages(userId, serviceId, stages) {
  await decideMatchedLeads(userId, serviceId, { items: [], decision: "Saved" }, stages);
}

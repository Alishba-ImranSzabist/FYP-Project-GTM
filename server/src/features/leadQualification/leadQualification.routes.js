import { Router } from "express";
import { z } from "zod";
import { asyncHandler, sendSuccess } from "../../utils/response.js";
import { protect, authorize } from "../../middleware/authMiddleware.js";
import { validate } from "../../middleware/validate.js";
import { USER_ROLES } from "../users/user.model.js";
import { BusinessLeadQualificationRun, ServiceLeadQualificationRun, MATCHED_LEAD_STAGES } from "./leadQualification.models.js";
import { qualificationStatus } from "./qualificationPolicy.js";
import { decideBusinessPipelineLeads, decideMatchedLeads, getBusinessLeadPipeline, getMatchedLeadPipeline,
  listLeadPipelineCampaigns, listMatchedLeadServices, saveMatchedLeadStages } from "./matchedLeads.service.js";
import * as qualification from "./leadQualification.service.js";

const router = Router();
const id = z.string().regex(/^[a-f\d]{24}$/i, "Enter a valid ID.");
const requestId = z.string().regex(/^[a-f\d]{24}$/i, "Enter a valid qualification request ID.");
const matchedLeadKey = z.string().regex(/^[a-f0-9]{64}$/);
const stageChanges = z.record(matchedLeadKey, z.enum(MATCHED_LEAD_STAGES));
const pipelineSelection = z.object({
  items: z.array(z.object({ key: matchedLeadKey, runId: id, expectedState: z.enum(["Pending", "Saved"]) }).strict())
    .refine(items => new Set(items.map(({ key, runId }) => `${key}:${runId.toLowerCase()}`)).size === items.length, "Select each lead only once."),
  decision: z.enum(["Saved", "Discarded"]),
  stages: stageChanges.default({}),
  expectedRevision: z.number().int().nonnegative().optional(),
}).strict().refine(({ items, decision, stages }) => decision === "Saved"
  ? items.every(({ expectedState }) => expectedState === "Pending") && Boolean(items.length || Object.keys(stages).length)
  : Boolean(items.length) && !Object.keys(stages).length, "Select leads or edit stages first.");
const runInput = z.object({
  runId: id,
  requestId: requestId.optional(),
  leadIds: z.array(z.string().trim().min(1).max(128)).min(1).max(100)
    .refine(ids => new Set(ids).size === ids.length, "Select each saved lead only once."),
  model: z.string().trim().min(1).max(100).default("auto"),
  style: z.enum(["conservative", "balanced", "creative"]).default("balanced"),
}).strict();

router.use(protect, authorize(USER_ROLES.BUSINESS, USER_ROLES.SERVICE_PROVIDER));
router.get("/matched-leads/services", authorize(USER_ROLES.SERVICE_PROVIDER), asyncHandler(async (req, res) => {
  sendSuccess(res, { services: await listMatchedLeadServices(req.user._id) });
}));
router.get("/matched-leads/:serviceId", authorize(USER_ROLES.SERVICE_PROVIDER),
  validate(z.object({ serviceId: id }), "params"), asyncHandler(async (req, res) => {
    sendSuccess(res, await getMatchedLeadPipeline(req.user._id, req.params.serviceId));
  }));
router.patch("/matched-leads/:serviceId/stages", authorize(USER_ROLES.SERVICE_PROVIDER),
  validate(z.object({ serviceId: id }), "params"),
  validate(z.object({ stages: stageChanges
    .refine((stages) => Object.keys(stages).length > 0, "Select at least one stage change.") }).strict()),
  asyncHandler(async (req, res) => {
    await saveMatchedLeadStages(req.user._id, req.params.serviceId, req.body.stages);
    sendSuccess(res, { saved: true }, "Lead stages saved.");
  }));
router.patch("/matched-leads/:serviceId/selection", authorize(USER_ROLES.SERVICE_PROVIDER),
  validate(z.object({ serviceId: id }), "params"),
  validate(pipelineSelection),
  asyncHandler(async (req, res) => {
    const { stages, ...selection } = req.body;
    sendSuccess(res, await decideMatchedLeads(req.user._id, req.params.serviceId, selection, stages));
  }));
router.get("/lead-pipeline/campaigns", authorize(USER_ROLES.BUSINESS), asyncHandler(async (req, res) => {
  sendSuccess(res, { campaigns: await listLeadPipelineCampaigns(req.user._id) });
}));
router.get("/lead-pipeline/:campaignId", authorize(USER_ROLES.BUSINESS),
  validate(z.object({ campaignId: id }), "params"), asyncHandler(async (req, res) => {
    sendSuccess(res, await getBusinessLeadPipeline(req.user._id, req.params.campaignId));
  }));
router.patch("/lead-pipeline/:campaignId/selection", authorize(USER_ROLES.BUSINESS),
  validate(z.object({ campaignId: id }), "params"), validate(pipelineSelection), asyncHandler(async (req, res) => {
    const { stages, ...selection } = req.body;
    sendSuccess(res, await decideBusinessPipelineLeads(req.user._id, req.params.campaignId, selection, stages));
  }));

router.get("/history", asyncHandler(async (req, res) => {
  const role = req.user.role === USER_ROLES.BUSINESS ? "Business" : "Service";
  sendSuccess(res, { runs: await qualification.listQualificationRuns(req.user._id, role) });
}));
router.post("/runs", validate(runInput), asyncHandler(async (req, res) => {
  const role = req.user.role === USER_ROLES.BUSINESS ? "Business" : "Service";
  const run = await qualification.createQualificationRun(req.user._id, role, req.body);
  sendSuccess(res, { run }, "Leads qualified.", 201);
}));
router.get("/requests/:requestId", validate(z.object({ requestId }), "params"), asyncHandler(async (req, res) => {
  const role = req.user.role === USER_ROLES.BUSINESS ? "Business" : "Service";
  sendSuccess(res, { run: await qualification.getQualificationRequest(req.user._id, role, req.params.requestId) });
}));
router.get("/runs/:id", validate(z.object({ id }), "params"), asyncHandler(async (req, res) => {
  const role = req.user.role === USER_ROLES.BUSINESS ? "Business" : "Service";
  sendSuccess(res, { run: await qualification.getQualificationRun(req.user._id, role, req.params.id) });
}));
router.delete("/runs/:id", validate(z.object({ id }), "params"), asyncHandler(async (req, res) => {
  const role = req.user.role === USER_ROLES.BUSINESS ? "Business" : "Service";
  sendSuccess(res, await qualification.deleteQualificationRun(req.user._id, role, req.params.id), "Qualification history deleted.");
}));
router.patch("/runs/:runId/leads/:leadId/decision", validate(z.object({ runId: id, leadId: z.string().min(1).max(128) }), "params"),
  validate(z.object({ decision: z.enum(["Approved", "Rejected"]) }).strict()), asyncHandler(async (req, res) => {
    const role = req.user.role === USER_ROLES.BUSINESS ? "Business" : "Service";
    const run = await qualification.decideQualificationLead(req.user._id, role, req.params.runId, req.params.leadId, req.body.decision);
    sendSuccess(res, { run });
  }));

export const adminQualificationRouter = Router();
adminQualificationRouter.use(protect, authorize(USER_ROLES.ADMIN));
adminQualificationRouter.get("/config", asyncHandler(async (_req, res) => sendSuccess(res, { config: await qualification.getQualificationConfig() })));
adminQualificationRouter.put("/config", validate(z.object({
  Business: z.array(z.number().int().min(0).max(100)).length(5),
  Service: z.array(z.number().int().min(0).max(100)).length(5),
  enabled: z.boolean(),
  instructions: z.string().trim().max(3000).default(""),
  expectedVersion: z.number().int().min(1).optional(),
}).strict().refine((config) => config.Business.reduce((a, b) => a + b, 0) === 100 && config.Service.reduce((a, b) => a + b, 0) === 100,
  { message: "Each role's weights must total 100." })), asyncHandler(async (req, res) => {
    const config = await qualification.saveQualificationConfig(req.user._id, req.body);
    sendSuccess(res, { config }, "Lead qualification settings saved.");
  }));
adminQualificationRouter.get("/logs", validate(z.object({ days: z.coerce.number().int().min(1).max(90).default(30) }).strict(), "query"), asyncHandler(async (req, res) => {
  const scope = { status: { $in: ["completed", "failed"] }, hiddenFromHistory: { $ne: true }, createdAt: { $gte: new Date(Date.now() - req.query.days * 86400000) } };
  const batches = await Promise.all([BusinessLeadQualificationRun, ServiceLeadQualificationRun].map((Run) =>
    Run.find(scope).sort({ createdAt: -1, _id: -1 }).limit(200).populate("userId", "fullName companyName role").lean()));
  const runs = batches.flat().sort((a, b) => b.createdAt - a.createdAt || String(b._id).localeCompare(String(a._id))).slice(0, 200);
  sendSuccess(res, { runs: runs.map((run) => ({ id: String(run._id), user: run.userId?.fullName || "User",
    workspace: run.userId?.companyName || "Workspace", role: run.role, requestedModel: run.model,
    model: run.providerModel || run.model,
    providerModels: [...new Set(run.leads.map((lead) => lead.providerModel).filter(Boolean))].sort(),
    legacyProviderModel: run.leads.length ? run.providerModel : undefined,
    leads: run.leads.length,
    qualified: run.leads.filter((lead) => qualificationStatus(lead.score) === "Qualified").length,
    needsReview: run.leads.filter((lead) => qualificationStatus(lead.score) === "Needs Review").length,
    status: run.status === "completed" ? "Completed" : "Failed", tokens: run.usage?.totalTokens || 0,
    time: Math.ceil((run.durationMs || 0) / 1000), date: run.createdAt.toISOString().slice(0, 10), errorMessage: run.errorMessage })) });
}));

export default router;

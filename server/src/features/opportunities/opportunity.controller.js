import { asyncHandler, sendSuccess } from "../../utils/response.js";
import * as opportunities from "./opportunity.service.js";

export const start = asyncHandler(async (req, res) => {
  const run = await opportunities.startOpportunityScan(req.user._id, req.body.serviceId, req.body.maxRecords);
  sendSuccess(res, { run }, "Google Search opportunity scan started.", 201);
});

export const config = asyncHandler(async (req, res) => {
  sendSuccess(res, await opportunities.getOpportunityConfig(req.user._id));
});

export const saveConfig = asyncHandler(async (req, res) => {
  await opportunities.saveOpportunityScraperSettings(req.user._id, req.body);
  sendSuccess(res, { saved: true });
});

export const latest = asyncHandler(async (req, res) => {
  const run = await opportunities.getLatestOpportunityScan(req.user._id, req.query.serviceId);
  sendSuccess(res, { run });
});

export const get = asyncHandler(async (req, res) => {
  const run = await opportunities.getOpportunityScan(req.user._id, req.params.runId);
  sendSuccess(res, { run });
});

export const cancel = asyncHandler(async (req, res) => {
  const run = await opportunities.cancelOpportunityScan(req.user._id, req.params.runId);
  sendSuccess(res, { run });
});

export const savedHistory = asyncHandler(async (req, res) => {
  const page = req.query.page;
  sendSuccess(res, await opportunities.getSavedOpportunityHistory(req.user._id, page));
});

export const savedRun = asyncHandler(async (req, res) => {
  sendSuccess(res, { run: await opportunities.getSavedOpportunityRun(req.user._id, req.params.runId) });
});

export const removeSavedRun = asyncHandler(async (req, res) => {
  sendSuccess(res, { run: await opportunities.removeSavedOpportunityRun(req.user._id, req.params.runId) });
});

export const saveResult = asyncHandler(async (req, res) => {
  const result = await opportunities.setOpportunitySaved(
    req.user._id,
    req.params.runId,
    req.params.resultId,
    req.body.saved,
  );
  sendSuccess(res, result, req.body.saved ? "Opportunity saved." : "Opportunity removed from saved items.");
});

export const findContact = asyncHandler(async (req, res) => {
  const result = await opportunities.findOpportunityContact(
    req.user._id,
    req.params.runId,
    req.params.resultId,
    req.body,
  );
  sendSuccess(res, { result }, "Contact check completed.");
});

export const saveSelectedResults = asyncHandler(async (req, res) => {
  const data = await opportunities.saveSelectedOpportunities(req.user._id, req.params.runId, req.body.resultIds);
  sendSuccess(res, data, "Selected opportunities saved.");
});

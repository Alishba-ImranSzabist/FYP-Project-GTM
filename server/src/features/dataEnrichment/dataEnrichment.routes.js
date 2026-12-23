import { Router } from "express";
import { z } from "zod";
import { protect, authorize } from "../../middleware/authMiddleware.js";
import { validate } from "../../middleware/validate.js";
import { asyncHandler, sendSuccess } from "../../utils/response.js";
import { USER_ROLES } from "../users/user.model.js";
import { env } from '../../config/env.js';
import { cancelRun, enrichReviewedLeads, getRun, retryTimedOutSource, saveCollectedLeads, startRun } from "./dataEnrichment.service.js";
import { apifySources, buildActorInputs, hasForeignLocation, locationParts, splitLocations } from "./apifySources.js";
import { ScraperSettings } from "./dataEnrichment.models.js";
import { enrichBusinessEmail, getSavedBusinessHistory, getSavedBusinessRun, removeSavedBusinessRun } from "./dataEnrichment.service.js";
import cityNames from "./pakistanCityNames.json" with { type: "json" };
import { pakistanCitySet, validAudienceDescription, validPakistanLocation, validSearchTerm } from "./collectionValidation.js";

const router = Router();
const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid ID.");
const pakistanCities = pakistanCitySet(cityNames);
const keyword = z.string().trim().min(2).max(100)
  .refine(validSearchTerm, "Enter meaningful business search terms and remove stray symbols.");
const source = z.enum(Object.keys(apifySources));
const runInput = z.object({
  campaignId: objectId,
  audienceDescription: z.string({ error: "Enter an audience or opportunity description." }).trim()
    .min(1, "Enter an audience or opportunity description.").max(1000)
    .refine(validAudienceDescription, "Describe the audience using words and remove stray symbols."),
  source: source.optional(),
  sources: z.array(source).min(1).max(4).optional(),
  keyword: keyword.optional(),
  keywords: z.array(keyword).min(1).max(20).optional(),
  location: z.string().trim().min(2).max(604).transform(splitLocations)
    .refine((locations) => locations.length >= 1 && locations.length <= 5 &&
      locations.every((location) => location.length >= 2 && location.length <= 120 &&
        !hasForeignLocation(location) && locationParts(location).length > 0 && validPakistanLocation(location, pakistanCities)), {
      message: "Enter up to five Pakistani locations, one per line. Use a city or an area and city, such as Gulberg, Lahore.",
    }).transform((locations) => locations.join("\n")),
  maxRecords: z.number().int().min(1).max(1000).default(10),
}).strict().transform(({ keyword: legacyKeyword, keywords, source, sources, ...criteria }) => ({
  ...criteria,
  sources: [...new Set(sources ?? [source ?? "maps"])],
  keywords: [...new Map((keywords ?? (legacyKeyword ? [legacyKeyword] : []))
    .map((term) => [term.toLowerCase(), term])).values()],
})).refine(({ keywords, maxRecords }) => keywords.length > 0 && keywords.length <= maxRecords, {
  path: ["keywords"],
  message: "Enter at least one search term and set the record limit at or above the number of terms.",
}).refine(({ sources, maxRecords }) => sources.length <= maxRecords, {
  path: ["maxRecords"],
  message: "Allow at least one record for each selected source.",
});

router.use(protect, authorize(USER_ROLES.BUSINESS));

router.get("/saved", validate(z.object({ page: z.coerce.number().int().min(1).max(10000).default(1) }).strict(), "query"), asyncHandler(async (req, res) => {
  sendSuccess(res, await getSavedBusinessHistory(req.user._id, req.query.page));
}));
router.get("/saved/:id", validate(z.object({ id: objectId }), "params"), asyncHandler(async (req, res) => {
  sendSuccess(res, await getSavedBusinessRun(req.user._id, req.params.id));
}));
router.delete("/saved/:id", validate(z.object({ id: objectId }), "params"), asyncHandler(async (req, res) => {
  await removeSavedBusinessRun(req.user._id, req.params.id);
  sendSuccess(res, { removed: true });
}));
const scraperPreferences = z.object({
  name: z.string().trim().min(1).max(80),
  enabled: z.boolean(),
  order: z.number().int().min(1).max(6),
  maxRecords: z.number().int().min(1).max(1000),
}).strict();
router.get("/sources", asyncHandler(async (req, res) => {
  const settings = await ScraperSettings.findOne({ userId: req.user._id }).lean();
  const sources = Object.fromEntries(Object.entries(apifySources).map(([id, config]) => [
    id, {
      ...config,
      preferences: settings?.sources?.[id],
      exampleInput: buildActorInputs(id, [{ keywords: ["bakeries"], limit: 5 }], "Gulberg, Lahore")[0],
    },
  ]));
  sendSuccess(res, { sources, apifyConfigured: Boolean(env.apify.token), apolloConfigured: Boolean(process.env.APOLLO_API_KEY?.trim()) });
}));
router.put("/sources", validate(z.object({
  maps: scraperPreferences, instagram: scraperPreferences, web: scraperPreferences, linkedin: scraperPreferences,
}).strict()), asyncHandler(async (req, res) => {
  await ScraperSettings.init();
  await ScraperSettings.updateOne({ userId: req.user._id }, { $set: { sources: req.body } }, { upsert: true });
  sendSuccess(res, {});
}));
router.post("/runs", validate(runInput), asyncHandler(async (req, res) => {
  const job = await startRun(req.user._id, req.body);
  sendSuccess(res, { job }, "Collection started.", 202);
}));
router.get("/runs/latest", asyncHandler(async (req, res) => {
  sendSuccess(res, await getRun(req.user._id));
}));
router.get("/runs/:id", validate(z.object({ id: objectId }), "params"), asyncHandler(async (req, res) => {
  sendSuccess(res, await getRun(req.user._id, req.params.id));
}));
router.post("/runs/:id/cancel", validate(z.object({ id: objectId }), "params"), asyncHandler(async (req, res) => {
  sendSuccess(res, await cancelRun(req.user._id, req.params.id));
}));
router.post("/runs/:id/retry", validate(z.object({ id: objectId }), "params"),
  validate(z.object({ source }).strict()),
  asyncHandler(async (req, res) => {
    sendSuccess(res, { job: await retryTimedOutSource(req.user._id, req.params.id, req.body.source) });
  }));
router.post("/runs/:id/save", validate(z.object({ id: objectId }), "params"),
  validate(z.object({ selectedIds: z.array(z.string().min(1).max(4096)).min(1).max(1000).optional() }).strict()),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await saveCollectedLeads(req.user._id, req.params.id, req.body.selectedIds));
  }));
router.post("/runs/:id/enrich", validate(z.object({ id: objectId }), "params"),
  validate(z.object({
    ids: z.array(z.string().min(1).max(4096)).min(1).max(5),
    options: z.object({ role: z.boolean(), email: z.boolean(), phone: z.boolean(), skip: z.boolean(), mobile: z.boolean().optional() }).strict(),
  }).strict().refine(({ options }) => options.role || options.email || options.phone, { message: "Choose at least one contact field." })), asyncHandler(async (req, res) => {
    sendSuccess(res, await enrichReviewedLeads(req.user._id, req.params.id, req.body.ids, req.body.options));
  }));

router.post("/runs/:id/email-lookup", validate(z.object({ id: objectId }), "params"),
  validate(z.object({
    leadId: z.string().min(1).max(4096),
    mode: z.enum(["fullenrich", "fullenrich-email", "guess", "poll", "poll-apollo"]),
  }).strict()), asyncHandler(async (req, res) => {
    sendSuccess(res, await enrichBusinessEmail(req.user._id, req.params.id, req.body.leadId, req.body.mode));
  }));

export default router;

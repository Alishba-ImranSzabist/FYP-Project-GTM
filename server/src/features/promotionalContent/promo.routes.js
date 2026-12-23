import { Router } from "express";
import { z } from "zod";
import { protect, authorize } from "../../middleware/authMiddleware.js";
import { asyncHandler, sendSuccess } from "../../utils/response.js";
import { ApiError } from "../../utils/ApiError.js";
import { getPromoConfig, getPromoPolicy, updatePromoConfig, updatePromoPolicy, promoConfigInput, promoPolicyInput, promoType, promoRole } from "./promo.config.js";
import { createPromoPrompt, createPromoContent, createContentImage, createContentReel, listPromoContent, getPromoContent, getPromoGeneration, savePromoContent, readPromoImage, readPromoReel, trackPromoDownload, listPromoLogs, promoProviderState } from "./promo.service.js";

const objectId = z.string().regex(/^[a-fA-F0-9]{24}$/, "Choose a valid saved record.");
const promptInput = z.strictObject({ campaignId: objectId, type: promoType });
const servicePromptInput = z.strictObject({ serviceId: objectId, type: promoType });
const generationFields = { promptId: objectId, prompt: z.string().trim().min(1).max(4000), requestId: z.uuid() };
const generationInput = promptInput.extend(generationFields);
const serviceGenerationInput = servicePromptInput.extend(generationFields);
const regenerationInput = z.strictObject({ regenerateId: objectId, requestId: z.uuid() });
const emptyInput = z.strictObject({});
const editInput = z.strictObject({
  headline: z.string().trim().min(1).max(100),
  caption: z.string().trim().min(1).max(2000),
  hashtags: z.string().trim().max(500),
  cta: z.string().trim().min(1).max(60),
  status: z.enum(["Draft", "Approved"]),
  sceneTexts: z.array(z.string().trim().min(1).max(90)).length(3).optional(),
});
function validate(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw ApiError.badRequest(issue.message, issue.path.length ? { [issue.path.join(".")]: issue.message } : undefined);
  }
  return result.data;
}

const router = Router();
router.use(protect);

const admin = Router();
admin.use(authorize("admin"));
admin.get("/config/:type", asyncHandler(async (req, res) =>
  sendSuccess(res, await getPromoConfig(validate(promoType, req.params.type)))));
admin.put("/config/:type", asyncHandler(async (req, res) =>
  sendSuccess(res, await updatePromoConfig(validate(promoType, req.params.type), validate(promoConfigInput, req.body)))));
admin.get("/config/:role/:type", asyncHandler(async (req, res) =>
  sendSuccess(res, await getPromoConfig(validate(promoType, req.params.type), validate(promoRole, req.params.role)))));
admin.put("/config/:role/:type", asyncHandler(async (req, res) =>
  sendSuccess(res, await updatePromoConfig(validate(promoType, req.params.type), validate(promoConfigInput, req.body),
    validate(promoRole, req.params.role)))));
admin.get("/policy", asyncHandler(async (_req, res) =>
  sendSuccess(res, { ...await getPromoPolicy(), ...promoProviderState() })));
admin.put("/policy", asyncHandler(async (req, res) =>
  sendSuccess(res, { ...await updatePromoPolicy(validate(promoPolicyInput, req.body)), ...promoProviderState() })));
admin.get("/logs", asyncHandler(async (_req, res) => sendSuccess(res, await listPromoLogs())));
router.use("/admin", admin);

router.use(authorize("business", "service_provider"));
router.get("/", asyncHandler(async (req, res) => sendSuccess(res, await listPromoContent(req.user._id, req.user.role))));
router.get("/requests/:requestId", asyncHandler(async (req, res) =>
  sendSuccess(res, await getPromoGeneration(req.user._id, validate(z.uuid(), req.params.requestId), req.user.role))));
router.get("/:id", asyncHandler(async (req, res) =>
  sendSuccess(res, await getPromoContent(req.user._id, validate(objectId, req.params.id), req.user.role))));
router.post("/prompt", asyncHandler(async (req, res) =>
  sendSuccess(res, await createPromoPrompt(req.user._id,
    validate(req.user.role === "service_provider" ? servicePromptInput : promptInput, req.body), req.user.role))));
router.post("/", asyncHandler(async (req, res) =>
  sendSuccess(res, await createPromoContent(req.user._id,
    validate(req.body?.regenerateId !== undefined ? regenerationInput
      : req.user.role === "service_provider" ? serviceGenerationInput : generationInput, req.body), req.user.role), "Text draft saved.", 201)));
router.post("/:id/image", asyncHandler(async (req, res) => {
  validate(emptyInput, req.body ?? {});
  return sendSuccess(res, await createContentImage(req.user._id, validate(objectId, req.params.id), req.user.role));
}));
router.get("/:id/image", asyncHandler(async (req, res) => {
  const { bytes, mimeType } = await readPromoImage(req.user._id, validate(objectId, req.params.id), req.user.role);
  res.set("Cache-Control", "private, no-store");
  res.type(mimeType).send(bytes);
}));
router.post("/:id/reel", asyncHandler(async (req, res) => {
  validate(emptyInput, req.body ?? {});
  return sendSuccess(res, await createContentReel(req.user._id, validate(objectId, req.params.id), req.user.role));
}));
router.get("/:id/reel", asyncHandler(async (req, res) => {
  const bytes = await readPromoReel(req.user._id, validate(objectId, req.params.id), req.user.role);
  res.set("Cache-Control", "private, no-store");
  res.type("video/mp4").send(bytes);
}));
router.patch("/:id", asyncHandler(async (req, res) =>
  sendSuccess(res, await savePromoContent(req.user._id, validate(objectId, req.params.id), validate(editInput, req.body), req.user.role))));
router.post("/:id/download", asyncHandler(async (req, res) => {
  validate(emptyInput, req.body ?? {});
  return sendSuccess(res, await trackPromoDownload(req.user._id, validate(objectId, req.params.id), req.user.role));
}));
export default router;

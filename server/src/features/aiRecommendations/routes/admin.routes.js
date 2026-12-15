import { Router } from "express";
import { getOrCreateRecommendationConfig } from "../services/admin/recommendationConfig.service.js";
import { serializeGeminiSettings, updateGeminiModels } from "../services/admin/geminiModels.service.js";
import { updateGeminiModelsSchema } from "../validators/geminiModels.validation.js";
import { protect, authorize } from "../../../middleware/authMiddleware.js";
import { validate } from "../../../middleware/validate.js";
import { sendSuccess } from "../../../utils/response.js";
import { AIRecommendationAttempt } from "../models/aiRecommendationAttempt.model.js";
import { AIRecommendation } from "../models/aiRecommendation.model.js";
import { User, USER_ROLES } from "../../users/user.model.js";
import * as configController from "../controllers/admin/recommendationConfigAdmin.controller.js";
import { updateRecommendationConfigSchema } from "../validators/admin.validation.js";

const router = Router();

router.use(protect, authorize(USER_ROLES.ADMIN));

router.get("/model", async (_req, res) => {
  sendSuccess(res, serializeGeminiSettings(await getOrCreateRecommendationConfig()));
});

router.put("/model", validate(updateGeminiModelsSchema), async (req, res) => {
  sendSuccess(res, await updateGeminiModels(req.user._id, req.body));
});

router.get("/usage", async (_req, res) => {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const records = await AIRecommendation.aggregate([
    { $match: { createdAt: { $gte: since } } },
    { $group: {
      _id: { userId: "$userId", provider: "$provider", modelName: "$providerModel" },
      requestCount: { $sum: 1 },
      totalTokens: { $sum: { $ifNull: ["$usage.totalTokens", { $add: [
        { $ifNull: ["$usage.inputTokens", 0] },
        { $ifNull: ["$usage.outputTokens", 0] },
        { $ifNull: ["$usage.thinkingTokens", 0] },
      ] }] } },
      lastUsedAt: { $max: "$createdAt" },
    } },
    { $sort: { lastUsedAt: -1 } },
    { $lookup: { from: User.collection.name, localField: "_id.userId", foreignField: "_id", as: "user" } },
    { $project: {
      _id: 0, userId: "$_id.userId", modelName: "$_id.modelName", provider: "$_id.provider",
      userName: { $arrayElemAt: ["$user.fullName", 0] },
      requestCount: 1, totalTokens: 1, lastUsedAt: 1,
    } },
  ]);
  const attempts = await AIRecommendationAttempt.find({ createdAt: { $gte: since } })
    .sort({ createdAt: -1, _id: -1 })
    .limit(50)
    .select("userId campaignName requestedModel model providerStatus errorStatus modelFailures outcome recommendationId totalTokens durationMs createdAt")
    .lean();
  sendSuccess(res, { records, attempts });
});

router.get("/config", configController.getConfig);
router.put(
  "/config",
  validate(updateRecommendationConfigSchema),
  configController.updateConfig
);

export default router;

import { Router } from "express";
import { protect, authorize } from "../../../middleware/authMiddleware.js";
import { validate } from "../../../middleware/validate.js";
import { USER_ROLES } from "../../users/user.model.js";
import * as controller from "../controllers/recommendation.controller.js";
import { sendSuccess } from "../../../utils/response.js";
import { getOrCreateRecommendationConfig } from "../services/admin/recommendationConfig.service.js";
import { getGeminiModels } from "../services/admin/geminiModels.service.js";
import {
  generateRecommendationSchema,
  recommendationIdParamsSchema,
  recommendationListQuerySchema,
  reviewCommentSchema,
} from "../validators/recommendation.validation.js";

const router = Router();

const businessOnly = [protect, authorize(USER_ROLES.BUSINESS)];
const businessOrServiceProvider = [protect, authorize(USER_ROLES.BUSINESS, USER_ROLES.SERVICE_PROVIDER)];

router.get("/models", ...businessOrServiceProvider, async (_req, res) => {
  const models = getGeminiModels(await getOrCreateRecommendationConfig());
  sendSuccess(res, models.filter(({ enabled }) => enabled).map(({ id, provider }) => ({
    id,
    provider,
    label: id === "qwen2.5-coder:14b" ? "Qwen 2.5 Coder 14B"
      : id === "qwen2.5-coder:7b" ? "Qwen 2.5 Coder 7B"
        : id === "gemini-3.1-flash-lite" ? "Gemini 3.1 Flash Lite" : "Gemini 3.5 Flash Lite",
  })));
});

router.get(
  "/",
  ...businessOnly,
  validate(recommendationListQuerySchema, "query"),
  controller.list
);

router.post(
  "/",
  ...businessOnly,
  validate(generateRecommendationSchema),
  controller.generate
);

router.get("/collection-campaigns", ...businessOnly, controller.collectionCampaigns);
router.get('/generation/:id', ...businessOnly, validate(recommendationIdParamsSchema, 'params'), controller.generationStatus);

router.get(
  "/:id",
  ...businessOnly,
  validate(recommendationIdParamsSchema, "params"),
  controller.getOne
);

router.delete(
  "/history/:id",
  ...businessOnly,
  validate(recommendationIdParamsSchema, "params"),
  controller.removeFromHistory
);

router.patch(
  "/:id/draft",
  ...businessOnly,
  validate(recommendationIdParamsSchema, "params"),
  controller.saveDraft
);

router.patch(
  "/:id/approve",
  ...businessOnly,
  validate(recommendationIdParamsSchema, "params"),
  validate(reviewCommentSchema),
  controller.approve
);

router.patch(
  "/:id/reject",
  ...businessOnly,
  validate(recommendationIdParamsSchema, "params"),
  validate(reviewCommentSchema),
  controller.reject
);

export default router;

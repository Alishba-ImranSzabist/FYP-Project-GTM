import { z } from "zod";
import { geminiModelId } from "./geminiModels.validation.js";

const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid MongoDB id.");

export const generateRecommendationSchema = z
  .object({
    campaignId: objectId,
    previousRecommendationId: objectId.optional(),
    model: z.enum(["fast", "detailed"]).default("fast"),
    geminiModel: z.union([z.literal("auto"), geminiModelId]).default("auto"),
    recommendationStyle: z
      .enum(["conservative", "balanced", "creative"])
      .default("balanced"),
  })
  .strict();

export const recommendationIdParamsSchema = z.object({
  id: objectId,
});

export const recommendationListQuerySchema = z.object({
  campaignId: objectId.optional(),
  purpose: z.enum(["collection", "history"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
}).refine(({ purpose, campaignId }) => purpose !== "collection" || Boolean(campaignId), {
  path: ["campaignId"],
  message: "Select a campaign to load collection recommendations.",
});

export const reviewCommentSchema = z
  .object({
    comment: z.string().trim().max(1000).optional().default(""),
  })
  .strict();

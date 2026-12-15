import { z } from "zod";
import { SUPPORTED_AI_MODELS } from "../constants/recommendation.constants.js";

export const aiModelId = z.enum(SUPPORTED_AI_MODELS.map(({ id }) => id));
export const geminiModelId = aiModelId;

export const updateGeminiModelsSchema = z.object({
  expectedVersion: z.number().int().positive(),
  models: z.array(z.object({
    id: aiModelId,
    provider: z.enum(["gemini", "openai-compatible"]),
    enabled: z.boolean(),
  }).strict()).min(1).max(4)
    .refine((models) => models.some(({ enabled }) => enabled), "Enable at least one model.")
    .refine((models) => new Set(models.map(({ id }) => id)).size === models.length, "Model IDs must be unique.")
    .refine((models) => models.every((model) => SUPPORTED_AI_MODELS.find(({ id }) => id === model.id)?.provider === model.provider), "The provider does not match the selected model."),
}).strict();

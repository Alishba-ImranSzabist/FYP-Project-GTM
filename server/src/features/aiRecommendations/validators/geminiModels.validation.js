import { z } from "zod";

export const geminiModelId = z.string().trim().max(100)
  .regex(/^gemini-[a-z0-9]+(?:[.-][a-z0-9]+)*$/, "Enter a Gemini model ID such as gemini-3.5-flash-lite.");

export const updateGeminiModelsSchema = z.object({
  expectedVersion: z.number().int().positive(),
  models: z.array(z.object({ id: geminiModelId, enabled: z.boolean() }).strict()).min(1).max(5)
    .refine((models) => models.some(({ enabled }) => enabled), "Enable at least one model.")
    .refine((models) => new Set(models.map(({ id }) => id)).size === models.length, "Model IDs must be unique."),
}).strict();

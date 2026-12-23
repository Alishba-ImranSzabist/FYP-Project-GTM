import { z } from "zod";
import { MAX_RECOMMENDATION_SECTIONS } from "../constants/recommendation.constants.js";
import { hasMeaningfulText } from '../../../utils/wizardValidation.js';


const sectionSchema = z
  .object({
    id: z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_-]{1,49}$/),
    title: z.string().trim().min(2).max(100).refine(value => hasMeaningfulText(value), 'Enter a meaningful section title.'),
    prompt: z.string().trim().min(10).max(3000).refine(value => hasMeaningfulText(value, 5), 'Enter meaningful prompt instructions.'),
    enabled: z.boolean().default(true),
    order: z.number().int().min(0).max(MAX_RECOMMENDATION_SECTIONS).default(0),
  })
  .strict();

export const updateRecommendationConfigSchema = z
  .object({
    adminInstructions: z.string().trim().max(3000).refine(value => !value || hasMeaningfulText(value, 5), 'Enter meaningful global instructions.').optional(),
    expectedVersion: z.number().int().positive(),
    sections: z
      .array(sectionSchema)
      .min(1, "At least one recommendation section is required.")
      .max(MAX_RECOMMENDATION_SECTIONS),
  })
  .strict()
  .superRefine((value, ctx) => {
    const ids = value.sections.map((section) => section.id);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({
        code: "custom",
        path: ["sections"],
        message: "Section IDs must be unique.",
      });
    }
    if (!value.sections.some((section) => section.enabled)) {
      ctx.addIssue({
        code: "custom",
        path: ["sections"],
        message: "At least one recommendation section must be enabled.",
      });
    }
  });

import { z } from "zod";
import { canonicalPublicUrl, opportunitySearchLimits } from "./opportunity.discovery.js";
import { businessDomain } from "../dataEnrichment/apollo.js";

const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Enter a valid ID.");
const maxRecords = z.number().int().min(1).max(opportunitySearchLimits.maxResults);

export const contactLookupSchema = z.object({
  mode: z.enum(["email", "apollo", "fullenrich", "mobile", "guess", "poll"]).optional(),
  apolloOptions: z.object({
    role: z.boolean(), email: z.boolean(), phone: z.boolean(), skip: z.boolean(),
  }).strict().refine(({ role, email, phone }) => role || email || phone, {
    message: "Enable at least one Apollo enrichment field.",
  }).optional(),
  personName: z.string().trim().min(2).max(160).optional(),
  identity: z.string().trim().min(1).max(2048).transform((value, ctx) => {
    if (z.email().safeParse(value).success) return { email: value };
    if (/^https:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[a-z0-9_%.-]+(?:[/?#]|$)/i.test(value)) {
      return { profileUrl: value };
    }
    const website = canonicalPublicUrl(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    if (website && businessDomain(website)) return { website };
    ctx.addIssue({ code: "custom", message: "Enter an official company website, an email, or a LinkedIn person profile." });
    return z.NEVER;
  }).optional(),
}).strict().optional();

export const createScanSchema = z.object({
  serviceId: objectId.optional(),
  maxRecords: maxRecords.optional(),
}).strict();

export const scraperSettingsSchema = z.record(z.string(), z.object({
  name: z.string().trim().min(1).max(80),
  enabled: z.boolean(),
  order: z.number().int().min(1).max(6),
  maxRecords,
}).strict());

export const runParamsSchema = z.object({
  runId: objectId,
}).strict();

export const resultParamsSchema = z.object({
  runId: objectId,
  resultId: z.string().regex(/^[a-f\d]{24}$/i, "Enter a valid opportunity ID."),
}).strict();

export const latestRunQuerySchema = z.object({
  serviceId: objectId.optional(),
}).strict();

export const historyQuerySchema = z.object({ page: z.coerce.number().int().min(1).max(10000).default(1) }).strict();

export const saveResultSchema = z.object({
  saved: z.boolean(),
}).strict();

export const saveSelectedResultsSchema = z.object({
  resultIds: z.array(objectId).min(1).max(opportunitySearchLimits.maxResults),
}).strict();

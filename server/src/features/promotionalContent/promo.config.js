import { z } from "zod";
import { ApiError } from "../../utils/ApiError.js";
import { CONTENT_TYPES, PROMO_ROLES, PromoConfig, ServicePromoConfig, PromoContent, PromoPolicy } from "./promo.models.js";

export const promoType = z.enum(CONTENT_TYPES);
export const promoRole = z.enum(PROMO_ROLES);
const text = z.string().trim().min(1).max(4000);
export const promoConfigInput = z.strictObject({
  systemPrompt: text, userPrompt: text,
  allowEdit: z.boolean(), allowReset: z.boolean(), version: z.number().int().positive(),
});
export const promoPolicyInput = z.strictObject({
  claims: z.boolean(), spam: z.boolean(), approval: z.boolean(), format: z.boolean(),
  daily: z.number().int().min(1).max(50),
  globalDaily: z.number().int().min(1).max(100),
  regeneration: z.number().int().min(0).max(10),
  version: z.number().int().positive(),
});

const configModel = role => role === "service_provider" ? ServicePromoConfig : PromoConfig;

export function defaultPromoConfig(type, role = "business") {
  const service = role === "service_provider";
  return {
    type,
    systemPrompt: service
      ? "Write professional, audience-specific promotional content grounded in the saved service listing and provider profile. Use truthful service information and a clear call to action."
      : "Write professional, audience-specific promotional content grounded in the saved campaign. Use truthful product information and a clear call to action.",
    userPrompt: `Create a compelling ${type.toLowerCase()} for {{saved_context}} using the ${service ? "service offering, target market, provider skills and opportunity and lead insights" : "campaign objective, audience, recommendation and lead insights"}. Include a visual direction, headline, caption and call to action.` + (type === "Reel" ? " Plan three five-second vertical scenes for the hook, benefit and call to action." : ""),
    allowEdit: true, allowReset: true, version: 1,
  };
}

export async function getPromoConfig(type, role = "business") {
  return configModel(role).findOneAndUpdate({ type }, { $setOnInsert: defaultPromoConfig(type, role) },
    { upsert: true, returnDocument: "after" }).lean();
}

export async function getPromoPolicy() {
  return PromoPolicy.findOneAndUpdate({ key: "business" }, { $setOnInsert: { key: "business" } },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }).lean();
}

export async function updatePromoConfig(type, input, role = "business") {
  await getPromoConfig(type, role);
  const { version, ...fields } = input;
  const result = await configModel(role).findOneAndUpdate({ type, version }, { $set: fields, $inc: { version: 1 } },
    { returnDocument: "after", runValidators: true }).lean();
  if (!result) throw ApiError.conflict("Prompt settings changed. Reload before saving.");
  return result;
}

export async function updatePromoPolicy(input) {
  const previous = await getPromoPolicy();
  const { version, ...fields } = input;
  const result = await PromoPolicy.findOneAndUpdate({ key: "business", version }, { $set: fields, $inc: { version: 1 } },
    { returnDocument: "after", runValidators: true }).lean();
  if (!result) throw ApiError.conflict("Content rules changed. Reload before saving.");
  if (result.daily > previous.daily || result.globalDaily > previous.globalDaily) {
    // Previously blocked drafts can recheck the new application quota.
    // Keep Cloudflare's own cooldowns in place.
    await PromoContent.updateMany({
      imageState: "failed",
      imageRetryAt: { $gt: new Date() },
      imageError: { $in: [
        "Daily generation limit reached. The quota resets at 00:00 UTC (5 AM Pakistan time).",
        /^This Reel needs \d+ more scene images\. Daily image quota is insufficient\. Retry after 00:00 UTC \(5 AM Pakistan time\)\.$/,
      ] },
    }, { $set: { imageError: "" }, $unset: { imageRetryAt: "" } });
  }
  return result;
}

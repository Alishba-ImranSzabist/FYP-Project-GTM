import { Types } from "mongoose";
import { ApiError } from "../../utils/ApiError.js";
import { env } from "../../config/env.js";
import { getPromoConfig, getPromoPolicy } from "./promo.config.js";
import { loadPromoContext } from "./promo.context.js";
import { generatePromoText } from "./promo.ai.js";
import { generatePromoImage, imageProviderConfigured } from "./promo.image.js";
import { DAILY_NEURONS, reserveText } from "./promo.quota.js";
import { IMAGE_SIZES, PromoContent, PromoPrompt } from "./promo.models.js";
import { generatePromoReel, REEL_STALE_MS } from "./promo.reel.js";

const textStaleAfter = () => Math.max(600000, env.ai.qwenTimeoutMs + env.ai.requestTimeoutMs + 60000);
const sourceField = role => role === "service_provider" ? "serviceId" : "campaignId";
const roleScope = role => role === "service_provider" ? { role } : { role: { $ne: "service_provider" } };

function serialize(item) {
  const { _id, role = "business", rootId, sourceName, type, version, brandName, prompt, promptVersion,
    headline, caption, hashtags, cta, imagePrompt, imageState, imageError, imageWidth, imageHeight, imageRetryAt, model, status,
    scenes, reelScenesReady, videoDuration, videoWidth, videoHeight, downloadedAt, createdAt, updatedAt } = item;
  const stale = imageState === "generating" && Date.now() - new Date(item.imageStartedAt).getTime() > (type === "Reel" ? REEL_STALE_MS : 180000);
  return { id: String(_id), sourceId: String(item[sourceField(role)]), rootId: String(rootId), role,
    sourceName, type, version, brandName, prompt, promptVersion, headline, caption, hashtags, cta,
    imagePrompt, imageState: stale ? "failed" : imageState, imageError: stale ? "Generation was interrupted. Retry from your saved draft." : imageError,
    imageWidth, imageHeight, imageRetryAt, model, status, scenes, reelScenesReady, videoDuration, videoWidth, videoHeight, downloadedAt, createdAt, updatedAt };
}

export async function createPromoPrompt(userId, input, role = "business") {
  const { type } = input;
  const field = sourceField(role);
  const sourceId = input[field];
  const [context, config, policy] = await Promise.all([
    loadPromoContext(userId, sourceId, role), getPromoConfig(type, role), getPromoPolicy(),
  ]);
  await reserveText(userId, "prompt", policy);
  const result = await generatePromoText({ context, config, policy, task: "prompt" });
  const record = await PromoPrompt.create({
    userId, role, [field]: sourceId, type, prompt: result.prompt, model: result.model,
    promptVersion: config.version, expiresAt: new Date(Date.now() + 86400000),
  });
  return { id: String(record._id), prompt: record.prompt, model: record.model,
    allowEdit: config.allowEdit, allowReset: config.allowReset, expiresAt: record.expiresAt };
}

async function findContent(userId, id, role = "business") {
  const item = await PromoContent.findOne({ _id: id, userId, ...roleScope(role), textState: "ready" });
  if (!item) throw ApiError.notFound("Promotional content not found.");
  return item;
}

export async function listPromoContent(userId, role = "business") {
  const items = await PromoContent.find({ userId, ...roleScope(role), textState: "ready" }).sort({ createdAt: -1 }).lean();
  return items.map(serialize);
}

export async function getPromoContent(userId, id, role = "business") {
  return serialize(await findContent(userId, id, role));
}

export async function getPromoGeneration(userId, requestId, role = "business") {
  const item = await PromoContent.findOne({ userId, requestId, ...roleScope(role) }).lean();
  if (!item) return { state: "missing" };
  if (item.textState === "ready") return { state: "ready", content: serialize(item) };
  if (item.textState === "failed") return { state: "failed", message: item.error || "Content generation failed." };
  if (Date.now() - item.createdAt.getTime() > textStaleAfter()) {
    return { state: "interrupted", message: "The previous generation was interrupted. Retry generation when ready." };
  }
  return { state: "generating" };
}

export async function createPromoContent(userId, input, role = "business") {
  const field = sourceField(role);
  const existing = await PromoContent.findOne({ userId, requestId: input.requestId, ...roleScope(role) });
  if (existing) {
    if (input.regenerateId) {
      const parent = await findContent(userId, input.regenerateId, role);
      if (String(existing.rootId) !== String(parent.rootId) || String(existing._id) === String(parent._id) ||
        (existing.parentId && String(existing.parentId) !== input.regenerateId)) {
        throw ApiError.conflict("This request ID belongs to a different generation.");
      }
    } else if (String(existing[field]) !== input[field] || existing.type !== input.type ||
      existing.prompt !== input.prompt || String(existing.rootId) !== String(existing._id)) {
      throw ApiError.conflict("This request ID belongs to a different generation.");
    }
    if (existing.textState === "ready") return serialize(existing);
    if (existing.textState === "failed") throw new ApiError(502, existing.error || "Generation failed. Start a new request.");
    if (Date.now() - existing.createdAt.getTime() > textStaleAfter()) {
      await PromoContent.updateOne({ _id: existing._id, textState: "generating" },
        { $set: { textState: "failed", error: "The previous generation was interrupted. Start a new request." } });
      throw new ApiError(502, "The previous generation was interrupted. Start a new request.");
    }
    throw ApiError.conflict("This generation is still processing. Check your history shortly.");
  }
  const parent = input.regenerateId ? await findContent(userId, input.regenerateId, role) : null;
  const sourceId = parent?.[field] || input[field];
  const type = parent?.type || input.type;
  const [context, config, policy] = await Promise.all([
    loadPromoContext(userId, sourceId, role), getPromoConfig(type, role), getPromoPolicy(),
  ]);
  let prompt;
  let version = 1;
  const id = new Types.ObjectId();
  const rootId = parent?.rootId || id;
  if (parent) {
    const lastAttempt = await PromoContent.findOne({ userId, rootId }).sort({ version: -1 }).lean();
    if (lastAttempt?.textState === "generating") {
      if (Date.now() - lastAttempt.createdAt.getTime() <= textStaleAfter()) throw ApiError.conflict("A regeneration is already in progress.");
      await PromoContent.updateOne({ _id: lastAttempt._id, textState: "generating" },
        { $set: { textState: "failed", error: "The previous regeneration was interrupted." } });
    }
    version = (lastAttempt?.version || parent.version) + 1;
    if (version - 1 > policy.regeneration) throw ApiError.tooManyRequests("Regeneration limit reached.");
    if (!config.allowEdit && parent.promptVersion !== config.version) throw ApiError.conflict("Prompt settings changed. Generate a new prompt first.");
    prompt = parent.prompt;
  } else {
    const generated = await PromoPrompt.findOne({
      _id: input.promptId, userId, ...roleScope(role), [field]: sourceId, type, expiresAt: { $gt: new Date() },
    });
    if (!generated || generated.promptVersion !== config.version) {
      const message = "Your generated prompt expired or settings changed. Generate a new prompt.";
      throw ApiError.conflict(message, { promptId: message });
    }
    if (!config.allowEdit && input.prompt !== generated.prompt) throw ApiError.forbidden("The administrator disabled prompt customization.");
    prompt = input.prompt;
  }
  let item;
  try {
    item = await PromoContent.create({
      _id: id, userId, role, [field]: sourceId, sourceName: (context.service || context.campaign).name,
      brandName: context.service?.name || context.businessProfile?.businessName || "",
      requestId: input.requestId, rootId, version, type, prompt, promptVersion: config.version,
      ...(parent && { parentId: parent._id }),
    });
  } catch (error) {
    if (error.code === 11000) throw ApiError.conflict("A generation is already in progress. Refresh history.");
    throw error;
  }
  try {
    await reserveText(userId, "content", policy);
    const fields = await generatePromoText({ context, config, policy, task: "content", prompt });
    const updated = await PromoContent.findOneAndUpdate({ _id: item._id, textState: "generating" },
      { $set: { ...fields, textState: "ready" } }, { returnDocument: "after" });
    if (!updated) throw ApiError.conflict("Content generation changed. Refresh history.");
    return serialize(updated);
  } catch (error) {
    await PromoContent.updateOne({ _id: item._id, textState: "generating" },
      { $set: { textState: "failed", error: error instanceof ApiError ? error.message : "Content generation failed." } });
    throw error;
  }
}

export async function createContentImage(userId, id, role = "business") {
  return createContentAsset(userId, id, false, role);
}

export async function createContentReel(userId, id, role = "business") {
  return createContentAsset(userId, id, true, role);
}

async function createContentAsset(userId, id, reel, role) {
  const item = await findContent(userId, id, role);
  if ((item.type === "Reel") !== reel) throw ApiError.badRequest("Choose the correct media generation endpoint for this content type.");
  const media = reel ? "Reel" : "Image";
  if (item.imageState === "ready") return serialize(item);
  if (item.imageRetryAt > new Date()) return serialize(item);
  const policy = await getPromoPolicy();
  const startedAt = new Date();
  const locked = await PromoContent.findOneAndUpdate({
    _id: id, userId, ...roleScope(role), textState: "ready", $or: [
      { imageState: { $in: ["pending", "failed"] } },
      { imageState: "generating", imageStartedAt: { $lt: new Date(Date.now() - (reel ? REEL_STALE_MS : 180000)) } },
    ],
  }, {
    $set: { imageState: "generating", imageStartedAt: startedAt, imageError: "" },
    $unset: { imageRetryAt: "" },
  }, { returnDocument: "after" });
  if (!locked) throw ApiError.conflict(`This ${media.toLowerCase()} is already being generated. Check the draft shortly.`);
  try {
    const generated = reel ? await generatePromoReel({ item: locked, userId, policy, onProgress: async count => {
      const result = await PromoContent.updateOne({ _id: id, userId, imageStartedAt: startedAt, imageState: "generating" },
        { $set: { reelScenesReady: count } });
      if (!result.matchedCount) throw ApiError.conflict("Reel generation changed. Reload the draft.");
    } }) : await generatePromoImage({
      userId, policy, imagePrompt: locked.imagePrompt, size: IMAGE_SIZES[locked.type],
    });
    const updated = await PromoContent.findOneAndUpdate(
      { _id: id, userId, imageStartedAt: startedAt, imageState: "generating" },
      { $set: { ...generated, imageState: "ready", imageError: "" } },
      { returnDocument: "after" },
    );
    if (!updated) throw ApiError.conflict(`${media} generation changed. Reload the draft.`);
    return serialize(updated);
  } catch (error) {
    const message = error instanceof ApiError ? error.message : `${media} generation failed. Your text draft is saved.`;
    const retrySeconds = Number(error?.retryAfter);
    await PromoContent.updateOne({ _id: id, userId, imageStartedAt: startedAt, imageState: "generating" },
      { $set: { imageState: "failed", imageError: message,
        ...(Number.isFinite(retrySeconds) && retrySeconds > 0 && { imageRetryAt: new Date(Date.now() + retrySeconds * 1000) }) } });
    // Text is already persisted; return the draft and actionable image error.
    return serialize(await findContent(userId, id, role));
  }
}

export async function savePromoContent(userId, id, fields, role = "business") {
  const item = await findContent(userId, id, role);
  const { sceneTexts, ...changes } = fields;
  const reel = item.type === "Reel";
  if (sceneTexts && !reel) throw ApiError.badRequest("Scene text is only available for Reels.");
  if (reel && item.scenes?.length !== 3) throw ApiError.badRequest("Regenerate the incomplete Reel.");
  if (reel && item.imageState === "generating" && serialize(item).imageState === "generating") {
    throw ApiError.conflict("Wait for the Reel to finish rendering before editing.");
  }
  const mediaChanged = reel && (changes.cta !== item.cta || sceneTexts?.some((text, index) => text !== item.scenes[index].text));
  if (changes.status === "Approved" && (item.imageState !== "ready" || mediaChanged)) {
    throw ApiError.badRequest(`Generate the ${reel ? "updated Reel" : "image"} before approving the content.`);
  }
  if (!reel) {
    item.set(changes);
    await item.save();
    return serialize(item);
  }
  if (sceneTexts) changes.scenes = item.scenes.map((scene, index) => ({ text: sceneTexts[index], imagePrompt: scene.imagePrompt }));
  const updated = await PromoContent.findOneAndUpdate({ _id: id, userId, updatedAt: item.updatedAt },
    { $set: { ...changes, ...(mediaChanged && { imageState: "pending", imageError: "" }) },
      ...(mediaChanged && { $unset: { video: "", videoWidth: "", videoHeight: "", videoDuration: "", imageRetryAt: "", downloadedAt: "" } }) },
    { returnDocument: "after" });
  if (!updated) throw ApiError.conflict("The Reel changed. Reload the draft before editing.");
  return serialize(updated);
}

export async function readPromoImage(userId, id, role = "business") {
  const item = await PromoContent.findOne({ _id: id, userId, ...roleScope(role), textState: "ready", imageState: "ready" }).select("+image");
  if (!item?.image) throw ApiError.notFound("Generated image not found.");
  return { bytes: item.image, mimeType: item.imageMimeType };
}

export async function readPromoReel(userId, id, role = "business") {
  const item = await PromoContent.findOne({ _id: id, userId, ...roleScope(role), type: "Reel", textState: "ready", imageState: "ready" }).select("+video");
  if (!item?.video) throw ApiError.notFound("Generated Reel not found.");
  return item.video;
}

export async function trackPromoDownload(userId, id, role = "business") {
  const item = await PromoContent.findOneAndUpdate({ _id: id, userId, ...roleScope(role), textState: "ready", imageState: "ready" },
    { $set: { downloadedAt: new Date() } }, { returnDocument: "after" });
  if (!item) throw ApiError.notFound("Generated media not found.");
  return serialize(item);
}

export async function listPromoLogs() {
  const items = await PromoContent.find().sort({ createdAt: -1 }).limit(500).lean();
  return items.map(({ _id, role = "business", type, createdAt, promptVersion, model, textState, imageState, error, imageError, tokens }) => ({
    id: String(_id), role, type, createdAt, promptVersion, model, tokens,
    status: textState === "failed" || imageState === "failed" ? "Failed" : imageState === "ready" ? "Success" : "Pending",
    error: error || imageError || "",
  }));
}

export function promoProviderState() {
  return { imageConfigured: imageProviderConfigured(), dailyNeuronBudget: DAILY_NEURONS };
}

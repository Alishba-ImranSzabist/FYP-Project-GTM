import { env } from "../../../../config/env.js";
import { ApiError } from "../../../../utils/ApiError.js";
import { AIRecommendationConfig } from "../../models/aiRecommendationConfig.model.js";
import { getOrCreateRecommendationConfig } from "./recommendationConfig.service.js";
import { SUPPORTED_AI_MODELS } from "../../constants/recommendation.constants.js";

export function getGeminiModels(config) {
  if (config.aiModels?.length) {
    return config.aiModels.map(({ id, provider, enabled }) => ({ id, provider, enabled }));
  }
  if (config.geminiModels?.length) {
    const legacy = config.geminiModels.map(({ id, enabled }) => ({ id, provider: "gemini", enabled }));
    return [...legacy, ...SUPPORTED_AI_MODELS.filter(({ provider }) => provider === "openai-compatible")
      .map(({ id, provider }) => ({ id, provider, enabled: Boolean(env.ai.compatibleApiKey && env.ai.compatibleBaseUrl) }))];
  }
  return SUPPORTED_AI_MODELS.map(({ id, provider }) => ({ id, provider, enabled: provider === "gemini" || Boolean(env.ai.compatibleApiKey && env.ai.compatibleBaseUrl) }));
}

export function serializeGeminiSettings(config) {
  const models = getGeminiModels(config);
  const modelDetails = models.map((model) => ({ ...model, label: SUPPORTED_AI_MODELS.find(({ id }) => id === model.id)?.label || model.id }));
  return {
    model: models.find(({ enabled }) => enabled)?.id,
    models: modelDetails,
    catalog: SUPPORTED_AI_MODELS,
    version: config.version,
    credentialsConfigured: Boolean(env.ai.geminiApiKey),
    providerCredentials: {
      gemini: Boolean(env.ai.geminiApiKey),
      "openai-compatible": Boolean(env.ai.compatibleApiKey && env.ai.compatibleBaseUrl),
    },
    maxOutputTokens: env.ai.maxOutputTokens,
    requestTimeoutMs: env.ai.requestTimeoutMs,
  };
}

export async function updateGeminiModels(adminId, { models, expectedVersion }) {
  const config = await getOrCreateRecommendationConfig();
  if (config.version !== expectedVersion) throw ApiError.conflict("Configuration changed. Reload it before saving again.");
  const previouslyEnabled = new Set(getGeminiModels(config).filter(({ enabled }) => enabled).map(({ id }) => id));
  await Promise.all(models.filter(({ id, enabled, provider }) => enabled && !previouslyEnabled.has(id) && provider === "gemini")
    .map(({ id }) => verifyGeminiModel(id)));
  if (models.some(({ provider, enabled }) => enabled && provider === "openai-compatible") &&
    (!env.ai.compatibleApiKey || !env.ai.compatibleBaseUrl)) {
    throw new ApiError(503, "Configure AI_API_KEY and AI_BASE_URL in the server environment before enabling Qwen models.");
  }

  const updated = await AIRecommendationConfig.findOneAndUpdate(
    { _id: config._id, version: expectedVersion },
    { $set: { aiModels: models, updatedBy: adminId }, $inc: { version: 1 }, $unset: { geminiModels: 1 } },
    { returnDocument: "after", runValidators: true }
  );
  if (!updated) throw ApiError.conflict("Configuration changed. Reload it before saving again.");
  return serializeGeminiSettings(updated);
}

async function verifyGeminiModel(id) {
  if (!env.ai.geminiApiKey) throw new ApiError(503, "Configure the Gemini API key before enabling a new model.");
  let response;
  let metadata;
  try {
    response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(id)}`, {
      headers: { "x-goog-api-key": env.ai.geminiApiKey },
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok) metadata = await response.json();
  } catch {
    throw new ApiError(503, "Could not verify the Gemini model. Try again shortly.");
  }
  if (response.status === 404 || (response.ok && !metadata?.supportedGenerationMethods?.includes("generateContent"))) {
    throw ApiError.badRequest(`${id} is unavailable or does not support content generation.`);
  }
  if (!response.ok) throw new ApiError(503, "Gemini could not verify model access. Check the API credentials or try again.");
}

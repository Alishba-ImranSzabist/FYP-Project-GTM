import { RECOMMENDATION_MODELS } from "../../constants/recommendation.constants.js";
import { ApiError } from "../../../../utils/ApiError.js";
import { generateWithGemini } from "./gemini.service.js";
import { env } from "../../../../config/env.js";

const cooldowns = new Map();
let projectCooldown;

export function selectGeminiModels(models, selection = "auto") {
  const enabled = models.filter(({ enabled }) => enabled).map(({ id }) => id);
  if (selection === "auto" && enabled.length) return enabled;
  if (enabled.includes(selection)) return [selection];
  throw ApiError.badRequest("Choose an enabled Gemini model or select Automatic.");
}

function canTryNext(error) {
  return !["not_configured", "project_quota"].includes(error.fallbackReason) &&
    ([429, 503, 504].includes(error.statusCode) || [404, 500, 502, 504].includes(error.providerStatus));
}

function retryError(cooldown, now) {
  return Object.assign(new ApiError(cooldown.status, cooldown.message), {
    retryAfter: String(Math.ceil((cooldown.retryAt - now) / 1000)),
    providerStatus: cooldown.providerStatus,
    providerModel: cooldown.providerModel,
  });
}

export async function generateWithSelectedProvider({
  modelKey,
  models,
  systemPrompt,
  userPrompt,
  exampleFile,
}) {
  const modelConfig = RECOMMENDATION_MODELS[modelKey];
  if (!modelConfig) {
    throw ApiError.badRequest("Choose a supported AI model.");
  }

  // Only Google Gemini is supported for AI recommendations.
  if (modelConfig.provider !== "gemini") {
    throw ApiError.badRequest("Only Google Gemini is supported for recommendations.");
  }

  const startedAt = Date.now();
  if (projectCooldown?.retryAt > startedAt) throw retryError(projectCooldown, startedAt);

  const deadline = startedAt + env.ai.requestTimeoutMs;
  let attempted = 0;
  let lastError;
  for (const [index, providerModel] of models.entries()) {
    const now = Date.now();
    const cooldown = cooldowns.get(providerModel);
    if (cooldown && cooldown.retryAt > now) {
      lastError ??= retryError(cooldown, now);
      continue;
    }
    cooldowns.delete(providerModel);
    const remainingMs = deadline - now;
    if (remainingMs < 1) break;
    const modelsLeft = models.length - index;
    const timeoutMs = attempted === 0 && modelsLeft > 2
      ? Math.floor(remainingMs * 0.4)
      : Math.floor(remainingMs / modelsLeft);
    attempted += 1;
    try {
      return await generateWithGemini({
        systemPrompt,
        userPrompt,
        exampleFile,
        providerModel,
        timeoutMs: Math.max(1, timeoutMs),
        unavailableRetries: models.length === 1 ? 2 : 0,
      });
    } catch (error) {
      error.providerModel = providerModel;
      lastError = error;
      if ([429, 503, 504].includes(error.statusCode) && error.fallbackReason !== "not_configured") {
        error.retryAfter ??= "30";
        for (const [id, entry] of cooldowns) {
          if (entry.retryAt <= now) cooldowns.delete(id);
        }
        const entry = {
          status: error.statusCode,
          message: error.message,
          providerStatus: error.providerStatus,
          providerModel,
          retryAt: Date.now() + Number(error.retryAfter) * 1000,
        };
        if (error.fallbackReason === "project_quota") projectCooldown = entry;
        else cooldowns.set(providerModel, entry);
      }
      if (!canTryNext(error)) throw error;
    }
  }
  if (models.length > 1 && lastError) {
    lastError.message = lastError.statusCode === 429
      ? "The enabled Gemini models are busy or rate-limited. Please try again shortly."
      : "No enabled Gemini model completed the recommendation. Please try again shortly.";
  }
  throw lastError ?? new ApiError(504, "Gemini took too long to respond. Please try again.");
}

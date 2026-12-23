import { RECOMMENDATION_MODELS } from "../../constants/recommendation.constants.js";
import { ApiError } from "../../../../utils/ApiError.js";
import { generateWithGemini } from "./gemini.service.js";
import { env } from "../../../../config/env.js";
import { generateWithOpenAICompatible } from "./openAICompatible.service.js";
import { SUPPORTED_AI_MODELS } from "../../constants/recommendation.constants.js";

const cooldowns = new Map();
let projectCooldown;
let compatibleServerCooldown;

export function selectGeminiModels(models, selection = "auto") {
  const enabled = models.filter(({ enabled }) => enabled).map(({ id }) => id);
  if (selection === "auto" && enabled.length) return enabled;
  if (enabled.includes(selection)) return [selection, ...enabled.filter((id) => id !== selection)];
  throw ApiError.badRequest("Choose an enabled AI model or select Automatic.");
}

function canTryNext(error) {
  if (error.providerStatus != null) return true;
  return [429, 503, 504].includes(error.statusCode);
}

function retryError(cooldown, now) {
  return Object.assign(new ApiError(cooldown.status, cooldown.message), {
    retryAfter: String(Math.ceil((cooldown.retryAt - now) / 1000)),
    providerStatus: cooldown.providerStatus,
    providerModel: cooldown.providerModel,
    fallbackReason: cooldown.fallbackReason,
  });
}

export async function generateWithSelectedProvider({
  modelKey,
  models,
  systemPrompt,
  userPrompt,
  exampleFile,
  validateOutput,
  onModelFailure,
  generateCompatible = generateWithOpenAICompatible,
}) {
  const modelConfig = RECOMMENDATION_MODELS[modelKey];
  if (!modelConfig) {
    throw ApiError.badRequest("Choose a supported AI model.");
  }

  let deadline = Date.now() + env.ai.requestTimeoutMs;
  let attempted = 0;
  let lastError;
  for (const [index, providerModel] of models.entries()) {
    const now = Date.now();
    const selected = RECOMMENDATION_MODELS[modelKey];
    const matchingCatalogModel = SUPPORTED_AI_MODELS.find(({ id }) => id === providerModel);
    const provider = matchingCatalogModel?.provider || (providerModel.startsWith("gemini-") ? "gemini" : selected.provider);
    if (provider === "gemini" && projectCooldown?.retryAt > now) {
      lastError ??= retryError(projectCooldown, now);
      onModelFailure?.({ model: providerModel, reason: "project_cooldown", status: projectCooldown.providerStatus });
      continue;
    }
    if (provider === "openai-compatible" && compatibleServerCooldown?.retryAt > now) {
      lastError ??= retryError(compatibleServerCooldown, now);
      onModelFailure?.({ model: providerModel, reason: "provider_cooldown", status: compatibleServerCooldown.providerStatus });
      continue;
    }
    const cooldownKey = `${provider}:${providerModel}`;
    const cooldown = cooldowns.get(cooldownKey);
    if (cooldown && cooldown.retryAt > now) {
      lastError ??= retryError(cooldown, now);
      onModelFailure?.({ model: providerModel, reason: "cooldown", status: cooldown.providerStatus ?? cooldown.status });
      continue;
    }
    cooldowns.delete(cooldownKey);
    const remainingMs = deadline - now;
    if (remainingMs < 1) break;
    const modelsLeft = models.length - index;
    const standardTimeoutMs = attempted === 0 && modelsLeft > 2
      ? Math.floor(remainingMs * 0.4)
      : Math.floor(remainingMs / modelsLeft);
    const preferredQwen = index === 0 && provider === "openai-compatible";
    const timeoutMs = preferredQwen ? Math.max(env.ai.qwenTimeoutMs, standardTimeoutMs) : standardTimeoutMs;
    attempted += 1;
    try {
      const generate = provider === "gemini" ? generateWithGemini : generateCompatible;
      const result = await generate({
        systemPrompt,
        userPrompt,
        ...(provider === "gemini" ? { exampleFile } : {}),
        providerModel,
        timeoutMs: Math.max(1, timeoutMs),
        preferred: preferredQwen,
        unavailableRetries: models.length === 1 ? 2 : preferredQwen ? 1 : 0,
      });
      try {
        result.parsed = validateOutput?.(result.text);
      } catch (error) {
        error.providerModel = providerModel;
        error.providerStatus ??= 200;
        error.fallbackReason ??= "invalid_response";
        error.totalTokens ??= result.totalTokens;
        throw error;
      }
      return result;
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
          fallbackReason: error.fallbackReason,
          retryAt: Date.now() + Number(error.retryAfter) * 1000,
        };
        if (error.fallbackReason === "project_quota") projectCooldown = entry;
        else if (provider === "openai-compatible" && error.providerStatus === 530) compatibleServerCooldown = entry;
        else cooldowns.set(cooldownKey, entry);
      }
      if (!canTryNext(error)) throw error;
      const failure = {
        model: providerModel,
        reason: error.fallbackReason || "provider_error",
        status: error.providerStatus ?? error.statusCode,
        durationMs: Date.now() - now,
        ...(Number.isFinite(error.totalTokens) && { totalTokens: error.totalTokens }),
        ...(error.part && { part: error.part }),
      };
      onModelFailure?.(failure);
      if (index < models.length - 1) {
        console.warn("[AI] Model attempt unsuccessful", failure);
        if (preferredQwen) deadline = Date.now() + env.ai.requestTimeoutMs;
      }
    }
  }
  if (models.length > 1 && lastError && lastError.providerStatus !== 530) {
    lastError.message = lastError.statusCode === 429
      ? "The enabled AI models are busy or rate-limited. Please try again shortly."
      : "No enabled AI model completed the recommendation. Please try again shortly.";
  }
  throw lastError ?? new ApiError(504, "The AI request took too long. Please try again.");
}

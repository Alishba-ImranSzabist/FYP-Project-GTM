import { ApiError } from "../../../utils/ApiError.js";
import { Campaign } from "../../campaigns/campaign.model.js";
import { env } from "../../../config/env.js";
import { AIRecommendationAttempt } from "../models/aiRecommendationAttempt.model.js";
import { AIRecommendation } from "../models/aiRecommendation.model.js";
import { RECOMMENDATION_MODELS, RECOMMENDATION_STATUS } from "../constants/recommendation.constants.js";
import { buildCampaignContext, assertCampaignReady } from "./context/campaignContext.service.js";
import { buildRecommendationPrompts } from "./context/promptBuilder.service.js";
import { generateWithSelectedProvider, selectGeminiModels } from "./providers/aiProvider.service.js";
import { generateQwenRecommendation } from "./providers/qwenRecommendation.service.js";
import { getGeminiModels } from "./admin/geminiModels.service.js";
import { assertRecommendationContent, normalizeRecommendationOutput, parseJsonObject } from "./recommendationOutput.service.js";
import { getOrCreateRecommendationConfig } from "./admin/recommendationConfig.service.js";

export function serializeRecommendation(document) {
  const result = document.toObject({ versionKey: false });
  result.id = String(result._id);
  result.campaignId = String(result.campaignId);
  result.reviewStatus = result.status;
  result.savedInHistory = !result.hiddenFromHistoryAt &&
    [RECOMMENDATION_STATUS.DRAFT, RECOMMENDATION_STATUS.APPROVED].includes(result.status);
  result.generatedAt = result.createdAt;
  result.mode = result.provider === "rules" ? "fallback" : "live";
  if (result.mode === "fallback") {
    delete result.overview.pilotEstimate;
    result.sections = result.sections.map((section) => section.id === "budget" && section.pilotBudget !== undefined ? {
      ...section,
      summary: "A budget recommendation requires Gemini.",
      range: { min: result.budgetMin, max: result.budgetMax },
      pilotBudget: false,
      note: result.budgetMax == null
        ? "Regenerate when Gemini is available for a budget recommendation based on your campaign dates and goals."
        : "The amount shown is your saved campaign budget. Regenerate for a Gemini budget recommendation.",
    } : section);
  }
  result.model = {
    id: result.modelId,
    requestedModel: result.requestedModel,
    provider: result.provider,
    providerModel: result.providerModel,
  };

  delete result._id;
  delete result.__v;
  delete result.userId;
  delete result.hiddenFromHistoryAt;
  return result;
}

const pendingGenerations = new Map();
const requestKey = (userId, requestId) => `${userId}:${requestId.toLowerCase()}`;

export async function generateCampaignRecommendation(userId, input) {
  const key = input.requestId ? requestKey(userId, input.requestId) : JSON.stringify([String(userId), input.campaignId, input.model, input.geminiModel ?? "auto", input.recommendationStyle, input.previousRecommendationId]);
  const pending = pendingGenerations.get(key);
  if (pending) return pending;

  const generation = trackCampaignRecommendation(userId, input);
  pendingGenerations.set(key, generation);
  try {
    return await generation;
  } finally {
    pendingGenerations.delete(key);
  }
}

async function trackCampaignRecommendation(userId, input) {
  const startedAt = Date.now();
  const attempt = {
    userId,
    campaignId: input.campaignId,
    requestedModel: input.geminiModel ?? "auto",
    outcome: "failed",
  };
  let reserved = false;

  try {
    let campaign;
    if (input.requestId) {
      const existingPlan = await AIRecommendation.findOne({ _id: input.requestId, userId });
      if (existingPlan) {
        if (String(existingPlan.campaignId) !== input.campaignId) throw ApiError.conflict('Generation request belongs to a different campaign.');
        return serializeRecommendation(existingPlan);
      }
      campaign = await Campaign.findOne({ _id: input.campaignId, userId });
      if (!campaign) throw ApiError.notFound('Campaign not found.');
      attempt.campaignName = campaign.name;
      try {
        await AIRecommendationAttempt.create({ ...attempt, _id: input.requestId, outcome: 'running' });
        reserved = true;
      } catch (error) {
        if (error.code === 11000) throw ApiError.conflict('This generation request has already been started. Check its status before retrying.');
        throw error;
      }
    }
    const result = await createCampaignRecommendation(userId, input, attempt, campaign);
    attempt.outcome = result.model?.provider || "failed";
    attempt.recommendationId = result.id;
    return result;
  } catch (error) {
    attempt.errorStatus = error.statusCode || 500;
    attempt.errorMessage = error instanceof ApiError ? error.message : 'The recommendation could not be generated. Please try again.';
    throw error;
  } finally {
    if (reserved || (!input.requestId && attempt.campaignName !== undefined)) {
      attempt.durationMs = Date.now() - startedAt;
      try {
        if (reserved) await AIRecommendationAttempt.updateOne({ _id: input.requestId, userId }, { $set: attempt });
        else await AIRecommendationAttempt.create(attempt);
      } catch (error) {
        console.warn("[Recommendations] Attempt log write failed", { code: error.code, name: error.name });
      }
    }
  }
}

export async function getGenerationStatus(userId, id) {
  const recommendation = await AIRecommendation.findOne({ _id: id, userId });
  if (recommendation) return { state: 'complete', recommendation: serializeRecommendation(recommendation) };
  const attempt = await AIRecommendationAttempt.findOne({ _id: id, userId });
  if (!attempt) throw ApiError.notFound('Generation request not found.');
  if (attempt.outcome === 'running' && pendingGenerations.has(requestKey(userId, id))) return { state: 'running' };
  if (attempt.outcome === 'running') {
    const message = 'Generation was interrupted by a server restart. Retry when ready.';
    await AIRecommendationAttempt.updateOne({ _id: id, userId, outcome: 'running' }, { $set: { outcome: 'failed', errorMessage: message, errorStatus: 503, durationMs: Date.now() - attempt.createdAt.getTime() } });
    return { state: 'failed', message };
  }
  return { state: 'failed', message: attempt.errorMessage || 'Generation could not be completed. Please retry.' };
}

async function createCampaignRecommendation(userId, input, attempt, ownedCampaign) {
  const campaign = ownedCampaign || await Campaign.findOne({
    _id: input.campaignId,
    userId,
  });

  if (!campaign) throw ApiError.notFound("Campaign not found.");
  attempt.campaignName = campaign.name;
  if (input.previousRecommendationId && !await AIRecommendation.exists({ _id: input.previousRecommendationId, userId, campaignId: campaign._id })) {
    throw ApiError.notFound('Previous recommendation not found for this campaign.');
  }
  assertCampaignReady(campaign);

  const modelConfig = RECOMMENDATION_MODELS[input.model];
  if (!modelConfig) throw ApiError.badRequest("Choose a supported AI model.");

  const [campaignContext, config] = await Promise.all([
    buildCampaignContext(campaign, userId),
    getOrCreateRecommendationConfig(),
  ]);
  const configuredModels = getGeminiModels(config);
  const models = selectGeminiModels(configuredModels, attempt.requestedModel);

  const enabledSections = config.sections
    .filter((section) => section.enabled)
    .sort((a, b) => a.order - b.order)
    .map(({ id, title, prompt }) => ({
      id: id === "leadsignals" ? "leadSignals" : id,
      title,
      prompt,
    }));

  if (!enabledSections.length) {
    throw ApiError.conflict("No recommendation sections are enabled. Ask an administrator to configure them.");
  }

  const startedAt = Date.now();
  const exampleFile = config.exampleFile?.uri && config.exampleFile?.mimeType &&
    config.exampleFile.expiresAt > new Date(startedAt + env.ai.requestTimeoutMs + Math.max(env.ai.qwenTimeoutMs, 300000)) ? config.exampleFile : undefined;
  const promptContext = {
    campaignContext,
    adminInstructions: config.adminInstructions,
    recommendationStyle: input.recommendationStyle,
  };
  const prompts = buildRecommendationPrompts({ ...promptContext, useExampleFile: Boolean(exampleFile), sections: enabledSections });

  let providerResult;
  try {
    const validateOutput = (text) => {
      const parsed = parseJsonObject(text);
      const returnedSections = new Set(parsed.sections?.map?.((section) => section?.id));
      if (!enabledSections.every(({ id }) => returnedSections.has(id))) {
        throw new ApiError(502, "The selected AI model omitted an enabled recommendation section.");
      }
      assertRecommendationContent(parsed, enabledSections);
      const assessment = parsed.assessment;
      if (!["recommendation", "rationale", "validation"].every((field) =>
        typeof assessment?.[field] === "string" && assessment[field].trim()
      )) throw new ApiError(502, "The selected AI model did not provide a complete campaign assessment.");
      return normalizeRecommendationOutput(parsed, { campaign: campaignContext.campaign, enabledSections });
    };
    providerResult = await generateWithSelectedProvider({
      modelKey: input.model, models, ...prompts, exampleFile, validateOutput,
      generateCompatible: (options) => generateQwenRecommendation({ ...options, sections: enabledSections, promptContext }),
      onModelFailure: (failure) => (attempt.modelFailures ??= []).push(failure),
    });
    attempt.providerStatus = 200;
    attempt.model = providerResult.providerModel;
    const failedTokens = attempt.modelFailures?.reduce((sum, failure) => sum + (failure.totalTokens || 0), 0) || 0;
    attempt.totalTokens = Number.isFinite(providerResult.totalTokens) || failedTokens ? (providerResult.totalTokens || 0) + failedTokens : undefined;
  } catch (error) {
    attempt.providerStatus = error.providerStatus;
    const failedTokens = attempt.modelFailures?.reduce((sum, failure) => sum + (failure.totalTokens || 0), 0) || 0;
    attempt.totalTokens = failedTokens || error.totalTokens;
    attempt.model = error.providerModel ?? attempt.model;
    throw error;
  }

  const durationMs = Date.now() - startedAt;

  const recommendation = await AIRecommendation.create({
    ...(input.requestId && { _id: input.requestId }),
    userId,
    campaignId: campaign._id,
    ...providerResult.parsed,
    status: RECOMMENDATION_STATUS.PENDING,
    modelId: input.model,
    requestedModel: attempt.requestedModel,
    provider: providerResult.provider,
    providerModel: providerResult.providerModel,
    campaignName: campaign.name,
    recommendationStyle: input.recommendationStyle,
    contextMetadata: {
      configVersion: config.version,
      promptVersion: "1.7.0",
    },
    usage: {
      inputTokens: providerResult.inputTokens,
      outputTokens: providerResult.outputTokens,
      thinkingTokens: providerResult.thinkingTokens,
      cachedInputTokens: providerResult.cachedInputTokens,
      totalTokens: providerResult.totalTokens,
      durationMs,
    },
  });

  return serializeRecommendation(recommendation);
}

const savedHistoryFilter = {
  status: { $in: [RECOMMENDATION_STATUS.DRAFT, RECOMMENDATION_STATUS.APPROVED] },
  hiddenFromHistoryAt: null,
};

const collectionRecommendationFilter = {
  ...savedHistoryFilter,
  status: RECOMMENDATION_STATUS.APPROVED,
};

export async function listCollectionCampaigns(userId) {
  const plans = await AIRecommendation.find({ userId, ...collectionRecommendationFilter })
    .select("campaignId overview sections targetAudience keywords").sort({ createdAt: -1, _id: -1 }).lean();
  const latestByCampaign = new Map();
  for (const { campaignId, ...plan } of plans) {
    const id = String(campaignId);
    if (!latestByCampaign.has(id)) latestByCampaign.set(id, plan);
  }
  const campaigns = await Campaign.find({ userId, _id: { $in: [...latestByCampaign.keys()] } })
    .select("name audience interests targetLocations").sort({ name: 1, _id: 1 }).lean();
  return campaigns.map(({ _id, ...campaign }) => {
    const id = String(_id);
    const { overview, sections, targetAudience, keywords } = latestByCampaign.get(id);
    return { ...campaign, id, recommendation: { overview, sections, targetAudience, keywords } };
  });
}

export async function assertCollectionRecommendation(userId, campaignId) {
  if (!await AIRecommendation.exists({ userId, campaignId, ...collectionRecommendationFilter })) {
    throw ApiError.badRequest("Approve and save an AI recommendation before starting a collection for this campaign.");
  }
}

export async function listUserRecommendations(userId, { campaignId, page, limit, purpose }) {
  const filter = {
    userId,
    ...(campaignId ? { campaignId } : {}),
    ...(purpose === "history" ? savedHistoryFilter : {}),
    ...(purpose === "collection" ? collectionRecommendationFilter : {}),
  };

  const [documents, total] = await Promise.all([
    AIRecommendation.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    AIRecommendation.countDocuments(filter),
  ]);

  const recommendations = documents.map(serializeRecommendation);
  if (purpose === "history" && recommendations.some(({ campaignName }) => !campaignName)) {
    const campaignIds = recommendations.filter(({ campaignName }) => !campaignName).map(({ campaignId }) => campaignId);
    const campaigns = await Campaign.find({ userId, _id: { $in: campaignIds } }).select("name").lean();
    const names = new Map(campaigns.map(({ _id, name }) => [String(_id), name]));
    for (const recommendation of recommendations) {
      recommendation.campaignName ||= names.get(recommendation.campaignId) || "Campaign unavailable";
    }
  }

  return {
    recommendations,
    total,
    page,
    pages: Math.ceil(total / limit),
  };
}

export async function removeRecommendationFromHistory(userId, id) {
  const result = await AIRecommendation.updateOne({
    _id: id,
    userId,
    ...savedHistoryFilter,
  }, { $set: { hiddenFromHistoryAt: new Date() } });
  if (!result.matchedCount) throw ApiError.notFound("Saved recommendation not found.");
}

export async function getUserRecommendation(userId, id) {
  const document = await AIRecommendation.findOne({ _id: id, userId });
  if (!document) throw ApiError.notFound("Recommendation not found.");
  return serializeRecommendation(document);
}

async function findOwnedRecommendation(userId, id) {
  const document = await AIRecommendation.findOne({ _id: id, userId });
  if (!document) throw ApiError.notFound("Recommendation not found.");
  return document;
}

export async function saveRecommendationDraft(userId, id) {
  return reviewRecommendation(userId, id, RECOMMENDATION_STATUS.DRAFT);
}

export async function approveUserRecommendation(userId, id, comment = "") {
  return reviewRecommendation(userId, id, RECOMMENDATION_STATUS.APPROVED, comment);
}

export async function rejectUserRecommendation(userId, id, comment = "") {
  return reviewRecommendation(userId, id, RECOMMENDATION_STATUS.REJECTED, comment);
}

async function reviewRecommendation(userId, id, status, comment = '') {
  const review = status === RECOMMENDATION_STATUS.DRAFT
    ? { reviewedBy: null, reviewedAt: null, comment: '' }
    : { reviewedBy: userId, reviewedAt: new Date(), comment };
  const updated = await AIRecommendation.findOneAndUpdate({ _id: id, userId, hiddenFromHistoryAt: null,
    status: { $in: [RECOMMENDATION_STATUS.PENDING, RECOMMENDATION_STATUS.DRAFT], $ne: status },
  }, { $set: { status, review } }, { returnDocument: 'after', runValidators: true });
  if (updated) return serializeRecommendation(updated);
  const current = await findOwnedRecommendation(userId, id);
  if (current.hiddenFromHistoryAt) throw ApiError.notFound('Saved recommendation not found.');
  if (current.status === status) return serializeRecommendation(current);
  throw ApiError.conflict('This recommendation has already been reviewed. Generate a new recommendation to change the decision.');
}

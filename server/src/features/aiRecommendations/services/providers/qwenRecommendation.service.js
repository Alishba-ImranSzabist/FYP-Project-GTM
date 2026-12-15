import { ApiError } from "../../../../utils/ApiError.js";
import { buildRecommendationPrompts } from "../context/promptBuilder.service.js";
import { parseJsonObject } from "../recommendationOutput.service.js";
import { generateWithOpenAICompatible } from "./openAICompatible.service.js";

const compactInstructions = "Keep the JSON compact. Use short phrases of at most 12 words in each text field, omit repeated explanations, and include one item per list unless a specific count is required. Include two audience segments when requested. Keep all required fields and omit markdown.";
const sectionsPerRequest = 3;
const partTimeoutMs = 110_000;
const maxPlanTimeoutMs = 300_000;

function readPart(text, sections) {
  const part = parseJsonObject(text);
  const sectionResults = new Map(Array.isArray(part.sections) ? part.sections.map((section) => [section?.id, section]) : []);
  const missing = sections.filter(({ id }) => !sectionResults.has(id)).map(({ id }) => id);
  if (missing.length) {
    throw new ApiError(502, `Qwen omitted required recommendation sections: ${missing.join(", ")}.`);
  }
  return { ...part, sections: sections.map(({ id }) => sectionResults.get(id)) };
}

export async function generateQwenRecommendation({ sections, promptContext, preferred, timeoutMs, ...options }) {
  const parts = Math.ceil(sections.length / sectionsPerRequest);
  const canRetryPart = options.providerModel === "qwen2.5-coder:7b";
  const deadline = Date.now() + (preferred && parts > 1
    ? Math.min((parts + Number(canRetryPart)) * partTimeoutMs, maxPlanTimeoutMs) : timeoutMs);
  const usage = {};
  let plan;
  let providerModel;
  let retryAvailable = canRetryPart;

  for (let offset = 0; offset < sections.length; offset += sectionsPerRequest) {
    const partSections = sections.slice(offset, offset + sectionsPerRequest);
    const prompts = buildRecommendationPrompts({
      ...promptContext,
      sections: partSections,
      continuedPlan: plan && { overview: plan.overview, strategy: plan.strategy, assessment: plan.assessment },
    });

    let userPrompt = prompts.userPrompt;
    const requiredSections = partSections.map(({ id }) => id).join(", ");
    const systemPrompt = `${prompts.systemPrompt}\n${compactInstructions}\nReturn every requested section as an object in the sections array, in this order: ${requiredSections}. Use those exact IDs.`;
    for (;;) {
      const remainingMs = deadline - Date.now();
      try {
        if (remainingMs < 1) {
          throw Object.assign(new ApiError(504, "Qwen took too long to complete the campaign plan."), { fallbackReason: "timeout" });
        }
        const result = await generateWithOpenAICompatible({
          ...options,
          systemPrompt,
          userPrompt,
          timeoutMs: Math.min(remainingMs, partTimeoutMs),
        });
        for (const key of ["inputTokens", "outputTokens", "totalTokens"]) {
          if (Number.isFinite(result[key])) usage[key] = (usage[key] ?? 0) + result[key];
        }

        const part = readPart(result.text, partSections);
        if (providerModel && result.providerModel !== providerModel) {
          throw new ApiError(502, "Qwen reported different models for the same campaign plan.");
        }
        providerModel = result.providerModel;
        plan ??= { ...part, sections: [] };
        plan.sections.push(...part.sections);
        break;
      } catch (error) {
        if (!error.fallbackReason) {
          error.providerStatus ??= 200;
          error.fallbackReason = "invalid_response";
        }
        if (Number.isFinite(error.totalTokens)) usage.totalTokens = (usage.totalTokens ?? 0) + error.totalTokens;
        if (retryAvailable && error.fallbackReason === "invalid_response" && deadline - Date.now() > 10_000) {
          retryAvailable = false;
          userPrompt = JSON.stringify({
            ...JSON.parse(prompts.userPrompt),
            correction: `${error.message} Regenerate this part as a JSON object with every requested section ID: ${requiredSections}.`,
          });
          continue;
        }
        error.part = Math.floor(offset / sectionsPerRequest) + 1;
        error.totalTokens = usage.totalTokens;
        throw error;
      }
    }
  }

  return { text: JSON.stringify(plan), provider: "openai-compatible", providerModel, ...usage };
}

import { env } from "../../../../config/env.js";
import { ApiError } from "../../../../utils/ApiError.js";
import { setTimeout as delay } from "node:timers/promises";

async function readCompletion(response) {
  if (!response.ok || !response.headers.get("content-type")?.includes("text/event-stream")) {
    return response.json().catch((error) => {
      if (error instanceof SyntaxError) return {};
      throw error;
    });
  }

  let pending = "";
  let content = "";
  let finishReason;
  let model;
  let usage;
  let finished = false;
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (pending + chunk).split("\n");
    pending = lines.pop();
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") {
        finished = true;
        break;
      }
      let event;
      try { event = JSON.parse(data); } catch { return {}; }
      if (event.error) return {};
      const choice = event.choices?.[0];
      content += choice?.delta?.content || "";
      finishReason = choice?.finish_reason ?? finishReason;
      model = event.model ?? model;
      usage = event.usage ?? usage;
    }
    if (finished) break;
  }
  if (!finished && !finishReason) return {};
  return { model, usage, choices: [{ message: { content }, finish_reason: finishReason }] };
}

export async function generateWithOpenAICompatible({ systemPrompt, userPrompt, providerModel, timeoutMs, unavailableRetries = 1 }) {
  const { compatibleApiKey, compatibleBaseUrl } = env.ai;
  if (!compatibleApiKey || !compatibleBaseUrl) {
    const error = new ApiError(503, "The Qwen-compatible AI server is not configured.");
    error.fallbackReason = "not_configured";
    throw error;
  }
  if (!systemPrompt?.trim() || !userPrompt?.trim()) throw ApiError.badRequest("System prompt or campaign prompt is missing.");

  let response;
  let payload;
  let retryAfterSeconds;
  let edgeErrorCode;
  const signal = AbortSignal.timeout(timeoutMs);
  const deadline = Date.now() + timeoutMs;
  const body = JSON.stringify({
    model: providerModel,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    response_format: { type: "json_object" },
    stream: true,
    stream_options: { include_usage: true },
    max_tokens: env.ai.maxOutputTokens,
  });
  try {
    for (let attempt = 0; ; attempt += 1) {
      response = await fetch(`${compatibleBaseUrl}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${compatibleApiKey}`, "Content-Type": "application/json" },
        signal,
        body,
      });
      if (response.status === 530) {
        const errorPage = await response.text();
        const diagnostic = response.headers.get("cf-error-code");
        edgeErrorCode = /^1\d{3}$/.test(diagnostic || "") ? diagnostic
          : errorPage.match(/(?:error\s*(?:code)?\s*[:#]?\s*|<title>\s*)(1\d{3})\b/i)?.[1];
      } else {
        payload = await readCompletion(response);
      }
      const retryAfter = response.headers.get("retry-after");
      retryAfterSeconds = /^\d+$/.test(retryAfter || "")
        ? Number(retryAfter) : Math.ceil((Date.parse(retryAfter) - Date.now()) / 1000);
      if (response.status !== 503 || attempt >= unavailableRetries) break;
      const backoffMs = retryAfterSeconds > 0 ? retryAfterSeconds * 1000 : 750 * 2 ** attempt;
      if (Date.now() + backoffMs + 5000 >= deadline) break;
      await delay(backoffMs, undefined, { signal });
    }
  } catch (cause) {
    const timeout = signal.aborted || cause?.name === "TimeoutError" || cause?.name === "AbortError";
    const error = new ApiError(timeout ? 504 : 503, timeout
      ? "Qwen took too long to respond. Please try again."
      : "The Qwen-compatible AI server is temporarily unreachable.");
    error.fallbackReason = timeout ? "timeout" : "connection";
    throw error;
  }

  if (!response.ok) {
    const gatewayTimeout = [504, 524].includes(response.status);
    const originUnavailable = response.status === 530;
    const error = new ApiError(gatewayTimeout ? 504 : originUnavailable ? 503 : [429, 503].includes(response.status) ? response.status : 502,
      response.status === 429 ? "The Qwen-compatible server rate limit was reached. Trying the next enabled model."
        : response.status === 401 || response.status === 403 ? "The Qwen-compatible server rejected its API key."
          : originUnavailable ? "The Qwen server is temporarily unreachable through its gateway. Trying another enabled model when available."
          : gatewayTimeout ? "The Qwen server gateway timed out before completing the response."
          : "The Qwen-compatible server could not complete this recommendation.");
    error.providerStatus = response.status;
    error.fallbackReason = {
      401: "credentials", 403: "credentials", 404: "model_unavailable", 429: "rate_limit",
      503: "overloaded", 504: "timeout", 524: "timeout", 530: "connection",
    }[response.status] || "provider_error";
    if (Number.isSafeInteger(retryAfterSeconds) && retryAfterSeconds > 0) error.retryAfter = String(retryAfterSeconds);
    console.warn("[AI compatible] Request rejected", { model: providerModel, status: response.status, ...(edgeErrorCode && { edgeErrorCode }) });
    throw error;
  }

  const choice = payload?.choices?.[0];
  const text = typeof choice?.message?.content === "string" ? choice.message.content.trim() : "";
  const usage = payload?.usage || {};
  if (!text || (choice.finish_reason && choice.finish_reason !== "stop")) {
    const truncated = choice?.finish_reason === "length";
    const error = new ApiError(502, truncated
      ? "Qwen reached its output token limit before completing the response."
      : "Qwen did not return a completed response.");
    error.providerStatus = response.status;
    error.fallbackReason = truncated ? "output_limit" : "invalid_response";
    error.totalTokens = usage.total_tokens;
    throw error;
  }
  return {
    text,
    provider: "openai-compatible",
    providerModel: payload?.model || providerModel,
    inputTokens: usage.prompt_tokens,
    outputTokens: usage.completion_tokens,
    totalTokens: usage.total_tokens,
  };
}

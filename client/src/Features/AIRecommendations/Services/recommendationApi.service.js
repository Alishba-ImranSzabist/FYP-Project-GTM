/** All HTTP calls for AI Recommendations live here. */

const configuredApiUrl = import.meta.env?.VITE_API_URL || "/api";
const API_URL = configuredApiUrl.replace(/\/+$/, "");

export class ApiError extends Error {
  constructor(message, { status = null, fieldErrors = {} } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.fieldErrors = fieldErrors || {};
  }
}

function readErrorMessage(json, status) {
  if (typeof json?.message === "string" && json.message.trim()) {
    return json.message.trim();
  }

  if (typeof json?.error?.message === "string" && json.error.message.trim()) {
    return json.error.message.trim();
  }

  if (typeof json?.error === "string" && json.error.trim()) {
    return json.error.trim();
  }

  if (typeof json?.data?.message === "string" && json.data.message.trim()) {
    return json.data.message.trim();
  }

  return `The request failed with status ${status}. Please try again.`;
}

function readFieldErrors(json) {
  return (
    json?.fieldErrors ||
    json?.errors ||
    json?.error?.fieldErrors ||
    json?.error?.errors ||
    {}
  );
}

/**
 * Shared request helper.
 * The backend's sendSuccess envelope is expected to return { data: ... }.
 * Error responses are read from the parsed `json` object.
 */
export async function request(path, { method = "GET", body, headers = {}, signal } = {}) {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const hasBody = body !== undefined;
  const timeout = normalizedPath.startsWith('/ai-recommendations') && !signal ? AbortSignal.timeout(20000) : null;
  const requestSignal = signal || timeout;

  let response;
  let rawText;
  try {
    response = await fetch(`${API_URL}${normalizedPath}`, {
      method,
      credentials: "include",
      signal: requestSignal,
      headers: {
        ...(hasBody ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      body: hasBody ? JSON.stringify(body) : undefined,
    });
    rawText = await response.text();
  } catch (error) {
    if (timeout?.aborted || requestSignal?.reason?.name === 'TimeoutError') throw new ApiError('The request timed out. Please try again.', { status: 0 });
    throw new ApiError(
      error?.message
        ? "Cannot reach the server. Check that the backend is running and try again."
        : "Cannot reach the server. Please check your connection and try again.",
      { status: 0 }
    );
  }

  let json = {};

  if (rawText) {
    try {
      json = JSON.parse(rawText);
    } catch {
      json = { message: rawText.slice(0, 400) };
    }
  }

  if (!response.ok || json?.success === false) {
    const message = readErrorMessage(json, response.status);
    console.error("[AI Recommendations] API request failed:", {
      path: normalizedPath,
      status: response.status,
      message,
    });

    throw new ApiError(message, {
      status: response.status,
      fieldErrors: readFieldErrors(json),
    });
  }

  return json?.data ?? json?.result ?? json;
}

function savedHistory(page, limit = 10) {
  return request(`/ai-recommendations?${new URLSearchParams({ purpose: "history", page, limit })}`);
}

async function listAllPages(load, key) {
  const first = await load(1);
  const items = [...first[key]];
  for (let page = 2; page <= first.pages; page += 1) {
    const result = await load(page);
    items.push(...result[key]);
  }
  return items;
}

async function collectionCampaigns() {
  try {
    return await request("/ai-recommendations/collection-campaigns");
  } catch (error) {
    // Older servers route this path to /:id and reject it as an invalid recommendation ID.
    if (error.status !== 404 && !(error.status === 400 && error.fieldErrors.id)) throw error;
  }

  const [history, campaigns] = await Promise.all([
    listAllPages((page) => savedHistory(page, 50), "recommendations"),
    listAllPages((page) => request(`/campaigns?${new URLSearchParams({ page, limit: 50 })}`), "campaigns"),
  ]);
  const approvedPlans = new Map();
  for (const item of history) {
    if (item.reviewStatus === "approved" && !approvedPlans.has(item.campaignId)) {
      approvedPlans.set(item.campaignId, item);
    }
  }
  return {
    campaigns: campaigns
      .filter(({ id }) => approvedPlans.has(id))
      .map((campaign) => ({ ...campaign, recommendation: approvedPlans.get(campaign.id) }))
      .sort((first, second) => first.name.localeCompare(second.name)),
  };
}

export const recommendationApiService = {
  collectionCampaigns,
  history: savedHistory,
  removeFromHistory: (id) => request(`/ai-recommendations/history/${encodeURIComponent(id)}`, { method: "DELETE" }),
  models: () => request("/ai-recommendations/models"),
  get: (recommendationId) => request(`/ai-recommendations/${encodeURIComponent(recommendationId)}`),

  generationStatus: (id) => request(`/ai-recommendations/generation/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(15000) }),

  generate: ({ campaign, model, aiModel, recommendationStyle = "balanced", previousRecommendationId, requestId }) => {
    if (!campaign?.id) {
      return Promise.reject(new ApiError("Select a saved campaign first."));
    }

    return request("/ai-recommendations", {
      method: "POST",
      body: {
        campaignId: campaign.id,
        model,
        geminiModel: aiModel,
        recommendationStyle,
        previousRecommendationId,
        requestId,
      },
      signal: AbortSignal.timeout(600000),
    });
  },

  saveDraft: (recommendationId) =>
    request(`/ai-recommendations/${recommendationId}/draft`, { method: "PATCH" }),

  approve: (recommendationId, comment = "") =>
    request(`/ai-recommendations/${recommendationId}/approve`, {
      method: "PATCH",
      body: { comment },
    }),

  reject: (recommendationId, comment = "") =>
    request(`/ai-recommendations/${recommendationId}/reject`, {
      method: "PATCH",
      body: { comment },
    }),
};

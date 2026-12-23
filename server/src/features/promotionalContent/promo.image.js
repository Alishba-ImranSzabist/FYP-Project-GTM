import { setTimeout as delay } from "node:timers/promises";
import { ApiError } from "../../utils/ApiError.js";
import { dailyQuotaError, reserveImage } from "./promo.quota.js";
import { inspectGeneratedImage } from "./promo.imageMetadata.js";

const model = "@cf/black-forest-labs/flux-2-klein-4b";
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 45000;
const MAX_RETRY_WAIT_MS = 10000;

export function imageProviderConfigured() {
  return Boolean(process.env.CLOUDFLARE_ACCOUNT_ID?.trim() && process.env.CLOUDFLARE_API_TOKEN?.trim());
}

export function decodeGeneratedImage(value) {
  if (typeof value !== "string" || value.length > Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 4 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(value) || (value.includes("=") && value.length % 4 !== 0)) {
    throw new ApiError(502, "Image provider returned an invalid or oversized image.");
  }
  const image = Buffer.from(value, "base64");
  if (image.length > MAX_IMAGE_BYTES) throw new ApiError(502, "Generated image is too large.");
  if (image.toString("base64").replace(/=+$/, "") !== value.replace(/=+$/, "")) {
    throw new ApiError(502, "Image provider returned invalid image data.");
  }
  return { image, ...inspectGeneratedImage(image) };
}

function retryWait(response, attempt) {
  const header = response.headers.get("retry-after");
  const requested = /^\d+$/.test(header || "") ? Number(header) * 1000 : Date.parse(header || "") - Date.now();
  return Math.min(86400000, Math.max(1500 * (attempt + 1), Number.isFinite(requested) ? requested : 0));
}

export async function generatePromoImage({ userId, policy, imagePrompt, size, fetchImage = fetch, wait = delay }) {
  if (!imageProviderConfigured()) throw new ApiError(503, "Image generation is not configured. Ask an administrator to configure Cloudflare.");
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID.trim();
  const token = process.env.CLOUDFLARE_API_TOKEN.trim();
  if (!/^[a-f0-9]{32}$/i.test(accountId) || /\s/.test(token)) {
    throw new ApiError(503, "Cloudflare account ID or API token format is invalid. Check the server configuration.");
  }
  // Newly issued user/account tokens have a five-character prefix, 40-character
  // secret body and eight-character checksum. Older unprefixed tokens still work.
  if (/^cf(?:ut|at)_/.test(token) && token.length !== 53) {
    throw new ApiError(503, "The Cloudflare API token appears incomplete. Copy the full Workers AI API token into the server configuration.");
  }
  if (typeof imagePrompt !== "string" || !imagePrompt.trim() || imagePrompt.length > 2000 ||
    !size || ![size.width, size.height].every(value => Number.isInteger(value) && value >= 256 && value <= 1920)) {
    throw ApiError.badRequest("Image direction or dimensions are invalid. Regenerate the content.");
  }
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${model}`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await reserveImage(userId, policy, size);
    const form = new FormData();
    form.set("prompt", imagePrompt);
    form.set("width", String(size.width));
    form.set("height", String(size.height));
    let response;
    let payload;
    const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    try {
      response = await fetchImage(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
        signal,
      });
      payload = await response.json().catch(error => {
        if (error instanceof SyntaxError) return null;
        throw error;
      });
    } catch (error) {
      // A timeout may have consumed inference. Retain the reservation and let the user retry.
      if (signal.aborted || ["TimeoutError", "AbortError"].includes(error?.name)) {
        throw new ApiError(504, "Cloudflare image generation timed out. Your text draft is saved; retry the image.");
      }
      throw new ApiError(503, "Cloudflare could not be reached. Your text draft is saved; retry when the connection recovers.");
    }
    if (response.ok && payload?.success !== false) return decodeGeneratedImage(payload?.result?.image);
    const codes = Array.isArray(payload?.errors) ? payload.errors.map(error => Number(error?.code)) : [];
    console.warn("[Promotional image] Request rejected", { status: response.status, codes });
    if (codes.includes(3036)) throw dailyQuotaError("Cloudflare's daily free quota is exhausted. Try again after 5 AM Pakistan time.");
    if (codes.includes(5035)) throw new ApiError(503, "Cloudflare requires a paid plan for this model. Ask an administrator to review free-model availability.");
    if (codes.some(code => [3007, 3008].includes(code)) || [408, 504, 524].includes(response.status)) {
      throw new ApiError(504, "Cloudflare image generation timed out. Your text draft is saved; retry the image.");
    }
    if (response.status === 401 || codes.some(code => [1000, 10000].includes(code))) {
      throw new ApiError(503, "Cloudflare rejected the API token. Ask an administrator to replace it with a valid Workers AI token.");
    }
    if (response.status === 403) {
      throw new ApiError(503, "Cloudflare denied model access. Ask an administrator to check the account and Workers AI token permissions.");
    }
    if ([404, 410].includes(response.status) || codes.some(code => [3042, 5007, 5028].includes(code))) {
      throw new ApiError(503, "The configured Cloudflare model is unavailable. Ask an administrator to check model availability.");
    }
    if (codes.includes(3040) || response.status === 503 || response.status === 429) {
      const waitMs = retryWait(response, attempt);
      if (attempt < 2 && waitMs <= MAX_RETRY_WAIT_MS) {
        await wait(waitMs);
        continue;
      }
      const error = new ApiError(503, "Cloudflare is busy or rate-limited. Your draft is saved; try generating the image later.");
      error.retryAfter = String(Math.ceil(waitMs / 1000));
      throw error;
    }
    if ([400, 413, 422].includes(response.status)) throw new ApiError(502, "Cloudflare rejected the image request. Regenerate the content with a valid visual direction.");
    if (response.status >= 500) throw new ApiError(503, "Cloudflare image service is temporarily unavailable. Your text draft is saved.");
    throw new ApiError(502, "Cloudflare could not generate this image. Try again or regenerate the content.");
  }
}

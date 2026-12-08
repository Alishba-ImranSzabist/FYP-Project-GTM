import { ApiError } from "../../utils/ApiError.js";

const API_BASE = "https://app.fullenrich.com/api/v2/";

function providerError(response, body) {
  if (response.status === 401) return new ApiError(503, "FullEnrich rejected the server API key. Check FULLENRICH_API_KEY.");
  if (response.status === 402 || body?.status === "CREDITS_INSUFFICIENT") {
    return new ApiError(402, "FullEnrich does not have enough credits for this lookup.");
  }
  if (response.status === 429 || body?.status === "RATE_LIMIT") {
    return new ApiError(429, "FullEnrich rate limit reached. Try again later.");
  }
  return new ApiError(response.status >= 500 ? 502 : 400,
    body?.message || `FullEnrich request failed with HTTP ${response.status}.`);
}

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return {};
  }
}

function authorizationHeaders() {
  const apiKey = process.env.FULLENRICH_API_KEY?.trim();
  if (!apiKey) throw new ApiError(503, "FullEnrich is not configured on the server.");
  return {
    Authorization: `Bearer ${apiKey}`,
    Accept: "application/json",
    "Content-Type": "application/json",
  };
}

export async function startFullEnrich(person, field, request = fetch) {
  const enrichFields = [];
  if (field === "email" || field === "both") enrichFields.push("contact.work_emails");
  if (field === "mobile" || field === "both") enrichFields.push("contact.phones");
  if (!enrichFields.length) throw new TypeError("FullEnrich supports work email and mobile lookups.");

  const response = await request(new URL("contact/enrich/bulk", API_BASE), {
    method: "POST",
    headers: authorizationHeaders(),
    body: JSON.stringify({
      name: `${person.full_name || [person.first_name, person.last_name].filter(Boolean).join(" ") || "Opportunity contact"} ${field}`,
      data: [{
        ...(person.first_name && { first_name: person.first_name }),
        ...(person.last_name && { last_name: person.last_name }),
        ...(person.domain && { domain: person.domain }),
        ...(person.company_name && { company_name: person.company_name }),
        ...(person.linkedin_url && { linkedin_url: person.linkedin_url }),
        enrich_fields: enrichFields,
      }],
    }),
    signal: AbortSignal.timeout(15000),
  }).catch((error) => {
    throw new ApiError(502, `Could not reach FullEnrich: ${error.name}.`);
  });
  const body = await readJson(response);
  if (!response.ok) throw providerError(response, body);
  if (typeof body.enrichment_id !== "string" || !body.enrichment_id) {
    throw new ApiError(502, "FullEnrich did not return an enrichment ID.");
  }
  return body.enrichment_id;
}

export async function getFullEnrichResult(enrichmentId, request = fetch) {
  const response = await request(
    new URL(`contact/enrich/bulk/${encodeURIComponent(enrichmentId)}`, API_BASE),
    {
      headers: authorizationHeaders(),
      signal: AbortSignal.timeout(15000),
    },
  ).catch((error) => {
    throw new ApiError(502, `Could not reach FullEnrich: ${error.name}.`);
  });
  const body = await readJson(response);
  if (!response.ok && response.status === 400 && body.code === "error.enrichment.in_progress") {
    return { status: "pending" };
  }
  if (!response.ok) throw providerError(response, body);
  if (body.status === "CREDITS_INSUFFICIENT") {
    throw new ApiError(402, "FullEnrich does not have enough credits for this lookup.");
  }
  if (body.status === "RATE_LIMIT") throw new ApiError(429, "FullEnrich rate limit reached. Try again later.");
  if (["CREATED", "IN_PROGRESS"].includes(body.status)) return { status: "pending" };
  if (body.status !== "FINISHED") {
    throw new ApiError(502, `FullEnrich returned an unexpected status: ${body.status || "missing"}.`);
  }
  return {
    status: "finished",
    record: Array.isArray(body.data) ? body.data[0] : undefined,
    credits: Number.isFinite(body.cost?.credits) ? body.cost.credits : undefined,
  };
}

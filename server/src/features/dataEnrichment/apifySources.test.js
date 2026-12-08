import assert from "node:assert/strict";
import { test } from "node:test";
import { apifySources, buildActorInputs, buildFallbackInput, normalizeMapBusinesses, normalizeSourceBusinesses, startWithFallback } from "./apifySources.js";

function safeUrl(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

test("builds Instagram profile discovery input with Apify's supported user search type", () => {
  const [input] = buildActorInputs("instagram", [{ keywords: ["event venue"], limit: 5 }], "Karachi, Pakistan");

  assert.deepEqual(input, {
    resultsType: "details",
    searchType: "user",
    search: "event venue Karachi, Pakistan",
    searchLimit: 5,
  });
});

test("uses a configured fallback actor when the primary hits its concurrent run limit", async () => {
  const calls = [];
  const started = await startWithFallback(["primary", "backup"], { searchQuery: "bakeries" }, async (actorId, input) => {
    calls.push({ actorId, input });
    if (actorId === "primary") {
      const error = new Error("concurrent limit");
      error.providerStatus = 402;
      error.providerErrorType = "concurrent-runs-limit-exceeded";
      throw error;
    }
    return { id: "run-1" };
  });

  assert.deepEqual(calls.map(({ actorId }) => actorId), ["primary", "backup"]);
  assert.equal(started.actorId, "backup");
  assert.equal(started.actorIndex, 1);
  assert.deepEqual(started.input, { searchQuery: "bakeries" });
  assert.equal(started.data.id, "run-1");
});

test("uses a configured fallback actor when the primary hits its memory limit", async () => {
  const calls = [];
  const started = await startWithFallback(["primary", "backup"], {}, async (actorId) => {
    calls.push(actorId);
    if (actorId === "primary") {
      const error = new Error("memory limit");
      error.providerErrorType = "actor-memory-limit-exceeded";
      throw error;
    }
    return { id: "run-2" };
  });

  assert.deepEqual(calls, ["primary", "backup"]);
  assert.equal(started.actorId, "backup");
  assert.equal(started.data.id, "run-2");
});

test("does not switch actors for billing or authorization failures", async () => {
  for (const [providerStatus, providerErrorType] of [[402, "insufficient-credit"], [403, undefined]]) {
    const error = new Error("provider denied the run");
    error.providerStatus = providerStatus;
    error.providerErrorType = providerErrorType;
    const calls = [];

    await assert.rejects(
      startWithFallback(["primary", "backup"], {}, async (actorId) => {
        calls.push(actorId);
        throw error;
      }),
      error,
    );
    assert.deepEqual(calls, ["primary"]);
  }
});

test("uses HarvestAPI as LinkedIn primary and adapts Deepmine fallback input", () => {
  assert.equal(apifySources.linkedin.actorId, "harvestapi~linkedin-company-search");
  assert.deepEqual(apifySources.linkedin.fallbackActorIds, ["deepmine~linkedin-company-search"]);
  const [harvestInput] = buildActorInputs("linkedin", [{ keywords: ["bakery"], limit: 8 }], "Karachi, Pakistan");
  assert.deepEqual(harvestInput, {
    scraperMode: "full",
    searchQuery: "bakery",
    locations: ["Karachi, Pakistan"],
    maxItems: 8,
  });

  assert.deepEqual(buildFallbackInput("C9BSvYBzjY6mUa7C8", {
    searchStringsArray: ["bakery"],
    maxCrawledPlacesPerSearch: 8,
  }), {
    searchStringsArray: ["bakery"],
    maxCrawledPlacesPerSearch: 8,
    countryCode: "pk",
    maxItems: 8,
  });

  assert.deepEqual(buildFallbackInput("deepmine~linkedin-company-search", {
    searchQuery: "bakery",
    locations: ["Karachi, Pakistan"],
    maxItems: 8,
  }), {
    searchKeywords: ["bakery"],
    searchLocation: "Karachi, Pakistan",
    maxResultsPerSearch: 8,
  });
});

test("normalizes HarvestAPI LinkedIn company results", () => {
  const [lead] = normalizeSourceBusinesses("linkedin", [{
    id: "company-1",
    name: "Example Bakery",
    linkedinUrl: "https://www.linkedin.com/company/example-bakery/",
    website: "https://example.com",
    locations: [{
      country: "PK",
      city: "Karachi",
      parsed: { countryCode: "PK", text: "Karachi, Pakistan", city: "Karachi" },
    }],
  }], 10, safeUrl, ["bakery"], "Karachi, Pakistan");

  assert.equal(lead.name, "Example Bakery");
  assert.equal(lead.profileUrl, "https://www.linkedin.com/company/example-bakery/");
  assert.equal(lead.website, "https://example.com/");
  assert.equal(lead.location, "Karachi, Pakistan");
});

test("passes compatible Instagram and Google Search fallback inputs through unchanged", () => {
  const instagramInput = { resultsType: "details", searchType: "user", search: "bakery Karachi", searchLimit: 8 };
  const webInput = { queries: "bakery Karachi", maxPagesPerQuery: 1, countryCode: "pk" };

  assert.deepEqual(buildFallbackInput("deepmine~instagram-scraper", instagramInput), instagramInput);
  assert.deepEqual(buildFallbackInput("I692nrPiOzcDuLSAY", webInput), webInput);
});

test("keeps public phone, email, and website fields from Apify business records", () => {
  const [lead] = normalizeSourceBusinesses("maps", [{
    id: "business-1",
    title: "Example Events",
    url: "https://maps.example/business-1",
    website: "https://example.com",
    email: "hello@example.com",
    phone: "+92 300 1234567",
    countryCode: "PK",
  }], 10, safeUrl);

  assert.equal(lead.website, "https://example.com/");
  assert.equal(lead.sourceEmail, "hello@example.com");
  assert.equal(lead.sourcePhone, "+92 300 1234567");
});

test("keeps public phone and email fields from Google Maps records", () => {
  const [lead] = normalizeMapBusinesses([{
    placeId: "place-1",
    title: "Example Bakery",
    url: "https://maps.example/place-1",
    website: "https://example.com",
    email: "hello@example.com",
    phone: "+92 300 1234567",
    countryCode: "PK",
  }], 10, "", safeUrl);

  assert.equal(lead.sourceEmail, "hello@example.com");
  assert.equal(lead.sourcePhone, "+92 300 1234567");
});

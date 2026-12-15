import assert from "node:assert/strict";
import { test } from "node:test";
import { apifySources, businessActorIds, buildActorInputs, buildFallbackInput, deepmineInstagram, normalizeMapBusinesses, normalizeSourceBusinesses, startWithFallback } from "./apifySources.js";
import { capacityRequests, planSourceRuns } from "./dataEnrichment.service.js";

function safeUrl(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

test("recovers only searches rejected at startup from an older collection", () => {
  const job = {
    keywords: ["boutique hotel", "guest house"], location: "Lahore, Pakistan", maxRecords: 6,
    sourceRuns: [
      { source: "instagram", expectedRuns: 2, limit: 3,
        runIds: ["already-started"],
        requests: [{ input: buildActorInputs("instagram", [{ keywords: ["boutique hotel"], limit: 2 }], "Lahore, Pakistan")[0] }],
        issues: ["Apify's concurrent run limit is reached."] },
      { source: "web", expectedRuns: 1, limit: 3, issues: ["Apify's concurrent run limit is reached."] },
    ],
  };
  const [blocked] = capacityRequests(job, "instagram");
  assert.equal(capacityRequests(job, "instagram").length, 1);
  assert.equal(blocked.input.search, "guest house Lahore, Pakistan");
  assert.equal(capacityRequests({ ...job, queuedRequests: [{ source: "instagram", state: "completed" }] }, "web").length, 1);
});

test("builds Instagram profile discovery input with Apify's supported user search type", () => {
  const [input] = buildActorInputs("instagram", [{ keywords: ["event venue"], limit: 5 }], "Karachi, Pakistan");

  assert.deepEqual(input, {
    resultsType: "details",
    searchType: "user",
    search: "event venue Karachi, Pakistan",
    searchLimit: 5,
  });
});

test("shares the first audience terms across sources and searches enough candidates to filter", () => {
  const terms = ["boutique hotel", "guest house", "serviced apartments", "linen washing"];
  const plans = planSourceRuns(["maps", "linkedin", "instagram", "web"], terms, 12);
  for (const plan of plans) {
    assert.equal(plan.limit, 3);
    assert.deepEqual(plan.terms, terms.slice(0, 3));
  }
  const [maps] = buildActorInputs("maps", [{ keywords: terms.slice(0, 3), limit: 1 }], "Gulberg, Lahore", { candidateSearch: true });
  assert.equal(maps.maxCrawledPlacesPerSearch, 3);
  assert.equal(maps.locationQuery, "Gulberg, Lahore, Pakistan");
  const [linkedin] = buildActorInputs("linkedin", [{ keywords: ["boutique hotel"], limit: 1 }], "Gulberg, Lahore", { candidateSearch: true });
  assert.equal(linkedin.maxItems, 3);
  const [instagram] = buildActorInputs("instagram", [{ keywords: ["boutique hotel Lahore"], limit: 1 }], "Gulberg, Lahore", { candidateSearch: true });
  assert.equal(instagram.search, "boutique hotel Lahore");
});

test("uses the Google Maps neighborhood field as evidence for an area match", () => {
  const places = [
    { title: "Local hotel", url: "https://maps.example/local", address: "Main Boulevard, Lahore", neighborhood: "Gulberg", countryCode: "PK" },
    { title: "Hotel outside area", url: "https://maps.example/other", address: "Model Town, Lahore", countryCode: "PK" },
  ];
  const matches = normalizeMapBusinesses(places, 3, "Gulberg, Lahore", safeUrl);
  assert.deepEqual(matches.map(({ name, locationMatch }) => [name, locationMatch]), [["Local hotel", "area"]]);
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

test("uses Deepmine first for Business Instagram and sends one location-qualified search", () => {
  const instagramInput = { resultsType: "details", searchType: "user", search: "bakery Clifton, Karachi, Pakistan", searchLimit: 8 };
  const webInput = { queries: "bakery Karachi", maxPagesPerQuery: 1, countryCode: "pk" };

  assert.deepEqual(businessActorIds("instagram").slice(0, 2), [deepmineInstagram, apifySources.instagram.actorId]);
  assert.equal(businessActorIds("instagram", { preferDeepmine: false })[0], apifySources.instagram.actorId);
  assert.deepEqual(buildFallbackInput(deepmineInstagram, instagramInput), {
    ...instagramInput, search: "bakery Clifton Karachi Pakistan", maxResults: 8,
  });
  assert.deepEqual(buildFallbackInput("I692nrPiOzcDuLSAY", webInput), webInput);
});

test("accepts a local office from the Deepmine LinkedIn output", () => {
  const [lead] = normalizeSourceBusinesses("linkedin", [{
    name: "Example hotel", linkedinUrl: "https://www.linkedin.com/company/example-hotel/",
    headquarters: "Dubai, UAE", headquartersCountry: "AE",
    offices: [{ address: "Gulberg, Lahore", city: "Lahore", country: "PK" }],
  }], 5, safeUrl, ["hotel"], "Gulberg, Lahore");
  assert.equal(lead.location, "Gulberg, Lahore");
  assert.equal(lead.locationMatch, "area");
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

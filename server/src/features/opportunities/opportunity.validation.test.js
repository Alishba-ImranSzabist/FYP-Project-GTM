import test from "node:test";
import assert from "node:assert/strict";
import {
  createScanSchema,
  contactLookupSchema,
  latestRunQuerySchema,
  resultParamsSchema,
  saveResultSchema,
  saveSelectedResultsSchema,
  scraperSettingsSchema,
} from "./opportunity.validation.js";

test("accepts a known Apollo lookup identity and rejects social post URLs", () => {
  assert.deepEqual(contactLookupSchema.parse({ identity: "example.com" }), {
    identity: { website: "https://example.com/" },
  });
  assert.deepEqual(contactLookupSchema.parse({ identity: "work@example.com" }), {
    identity: { email: "work@example.com" },
  });
  assert.equal(contactLookupSchema.safeParse({ identity: "https://www.linkedin.com/in/example" }).success, true);
  assert.equal(contactLookupSchema.safeParse({ identity: "https://www.facebook.com/example/posts/123" }).success, false);
  assert.equal(contactLookupSchema.safeParse({ identity: "127.0.0.1" }).success, false);
  assert.equal(contactLookupSchema.safeParse(undefined).success, true);
  assert.equal(contactLookupSchema.safeParse({ mode: "mobile" }).success, true);
  assert.equal(contactLookupSchema.safeParse({ mode: "apollo" }).success, true);
  assert.equal(contactLookupSchema.safeParse({ mode: "fullenrich" }).success, true);
  assert.equal(contactLookupSchema.safeParse({ mode: "guess" }).success, true);
  assert.deepEqual(contactLookupSchema.parse({
    personName: "Jane Doe",
    identity: "acme.com",
    mode: "guess",
  }), {
    personName: "Jane Doe",
    identity: { website: "https://acme.com/" },
    mode: "guess",
  });
  assert.equal(contactLookupSchema.safeParse({ personName: "J" }).success, false);
  assert.equal(contactLookupSchema.safeParse({ mode: "phone" }).success, false);
});

test("validates optional service IDs and rejects unexpected scan options", () => {
  assert.equal(createScanSchema.safeParse({}).success, true);
  assert.equal(createScanSchema.safeParse({ serviceId: "a".repeat(24) }).success, true);
  assert.equal(createScanSchema.safeParse({ serviceId: "not-an-id" }).success, false);
  assert.equal(createScanSchema.safeParse({ serviceId: "a".repeat(24), actorId: "linkedin" }).success, false);
});

test("bulk save accepts valid IDs within the scan limit", () => {
  const id = "a".repeat(24);
  assert.equal(saveSelectedResultsSchema.safeParse({ resultIds: [id] }).success, true);
  assert.equal(saveSelectedResultsSchema.safeParse({ resultIds: [] }).success, false);
  assert.equal(saveSelectedResultsSchema.safeParse({ resultIds: [id, "invalid"] }).success, false);
  assert.equal(saveSelectedResultsSchema.safeParse({ resultIds: Array(1001).fill(id) }).success, false);
});

test("validates user-entered scan and scraper record limits", () => {
  assert.equal(createScanSchema.safeParse({ maxRecords: 125 }).success, true);
  assert.equal(createScanSchema.safeParse({ maxRecords: 1001 }).success, false);
  const actor = { name: "Google Search", enabled: true, order: 1, maxRecords: 125 };
  assert.equal(scraperSettingsSchema.safeParse({ "apify~google-search-scraper": actor }).success, true);
  assert.equal(scraperSettingsSchema.safeParse({ "apify~google-search-scraper": { ...actor, maxRecords: 0 } }).success, false);
});

test("validates run result IDs and explicit saved state", () => {
  assert.equal(resultParamsSchema.safeParse({ runId: "a".repeat(24), resultId: "b".repeat(24) }).success, true);
  assert.equal(resultParamsSchema.safeParse({ runId: "a".repeat(24), resultId: "invalid" }).success, false);
  assert.equal(saveResultSchema.safeParse({ saved: true }).success, true);
  assert.equal(saveResultSchema.safeParse({ saved: "yes" }).success, false);
  assert.equal(latestRunQuerySchema.safeParse({ serviceId: "a".repeat(24) }).success, true);
});

import assert from "node:assert/strict";
import test from "node:test";
import { env } from "../../config/env.js";
import { AIRecommendation } from "../aiRecommendations/models/aiRecommendation.model.js";
import { Campaign } from "../campaigns/campaign.model.js";
import { apifySources, deepmineInstagram } from "./apifySources.js";
import { DataCollectionJob, Lead, ScraperSettings } from "./dataEnrichment.models.js";
import { getRun, startRun } from "./dataEnrichment.service.js";

const sources = ["maps", "linkedin", "instagram", "web"];
const userId = "000000000000000000000001";
const campaignId = "000000000000000000000002";
const jobId = "000000000000000000000003";

function mockJobStorage(t) {
  let record;
  function read() { return DataCollectionJob.hydrate(record); }
  function apply(operation, fields, arrayFilters) {
    for (const [path, value] of Object.entries(fields)) {
      const [root, position, field] = path.split(".");
      if (!position) {
        record[root] = value;
        continue;
      }
      const alias = position.slice(2, -1);
      const filter = arrayFilters.find((entry) => Object.keys(entry).some((key) => key.startsWith(`${alias}.`)));
      assert.ok(filter, `Missing filter for ${path}`);
      for (const row of record[root]) {
        if (!Object.entries(filter).every(([key, expected]) => row[key.slice(alias.length + 1)] === expected)) continue;
        if (operation === "$set") row[field] = value;
        if (operation === "$unset") delete row[field];
        if (operation === "$push") (row[field] ??= []).push(value);
        if (operation === "$addToSet" && !(row[field] ??= []).includes(value)) row[field].push(value);
      }
    }
  }
  function update(filter, changes, options = {}) {
    const requestFilter = filter.queuedRequests?.$elemMatch;
    if (requestFilter && !record.queuedRequests.some((row) => Object.entries(requestFilter).every(([key, value]) =>
      value instanceof Date ? row[key]?.getTime() === value.getTime() : (row[key] ?? null) === value))) return false;
    const positions = options.arrayFilters ?? [];
    for (const [operation, fields] of Object.entries(changes)) {
      if (operation.startsWith("$")) apply(operation, fields, positions);
      else record[operation] = fields;
    }
    return true;
  }
  t.mock.method(Campaign, "exists", async () => true);
  t.mock.method(AIRecommendation, "exists", async () => true);
  t.mock.method(ScraperSettings, "findOne", () => ({ lean: async () => null }));
  t.mock.method(DataCollectionJob, "init", async () => {});
  t.mock.method(DataCollectionJob, "create", async (body) => {
    record = { ...body, _id: jobId, createdAt: new Date() };
    return read();
  });
  t.mock.method(DataCollectionJob, "findOne", async () => read());
  t.mock.method(DataCollectionJob, "findById", async () => read());
  t.mock.method(DataCollectionJob, "findOneAndUpdate", async (...args) => update(...args) ? read() : null);
  t.mock.method(DataCollectionJob, "updateOne", async (...args) => ({ matchedCount: Number(update(...args)) }));
  t.mock.method(Lead, "find", () => ({ sort: () => ({ lean: async () => [] }) }));
  return () => record;
}

test("collection polls four sources, filters locations, bounds fallbacks, and skips paid searches after the lead limit", async (t) => {
  const getJob = mockJobStorage(t);
  const token = env.apify.token;
  env.apify.token = "mock-token";
  t.after(() => { env.apify.token = token; });

  const outOfArea = "Model Town, Lahore";
  const inArea = "Gulberg, Lahore";
  const mapRow = (id, address) => ({ title: `Hotel ${id}`, placeId: id, url: `https://maps.example/${id}`, address, countryCode: "PK" });
  const linkedinRow = (id, address) => ({ name: `Boutique Hotel ${id}`, linkedinUrl: `https://linkedin.com/company/hotel-${id}`, locations: [{ address, country: "PK" }] });
  const instagramRow = (id) => ({ username: `hotel_${id}`, fullName: "Boutique Hotel", biography: inArea });
  const webRow = (id) => ({ title: "Boutique Hotel", url: `https://hotel-${id}.example/`, description: inArea });
  const fixtures = new Map([
    [apifySources.maps.actorId, [mapRow("outside-1", outOfArea), mapRow("outside-2", outOfArea), mapRow("outside-3", outOfArea), mapRow("inside", inArea)]],
    [apifySources.linkedin.actorId, [linkedinRow("outside", outOfArea)]],
    [apifySources.linkedin.fallbackActorIds[0], [1, 2, 3].map((id) => linkedinRow(id, inArea))],
    [deepmineInstagram, []],
    [apifySources.instagram.actorId, [1, 2, 3].map(instagramRow)],
    [apifySources.web.actorId, [{ organicResults: [webRow(1)] }]],
  ]);

  const starts = [];
  t.mock.method(globalThis, "fetch", async (value, options) => {
    const url = new URL(value);
    assert.equal(url.origin, "https://api.apify.com");
    const [, , collection, id] = url.pathname.split("/");
    if (collection === "acts") {
      assert.equal(options.method, "POST");
      assert.ok(fixtures.has(id));
      const input = JSON.parse(options.body);
      starts.push({ actor: id, input });
      return Response.json({ data: { id } });
    }
    assert.equal(options.method, "GET");
    if (collection === "actor-runs") return Response.json({ data: { status: "SUCCEEDED", defaultDatasetId: id } });
    assert.equal(collection, "datasets");
    assert.ok(fixtures.has(id));
    return Response.json(fixtures.get(id).slice(0, Number(url.searchParams.get("limit"))));
  });

  await startRun(userId, {
    campaignId, sources, location: inArea, maxRecords: 12,
    keywords: ["boutique hotel", "guest house", "serviced apartments", "laundry service"],
  });
  assert.equal(starts.length, 0);
  await getRun(userId, jobId);
  assert.deepEqual(new Set(starts.map(({ actor }) => actor)), new Set([apifySources.maps.actorId, apifySources.linkedin.actorId, deepmineInstagram, apifySources.web.actorId]));
  assert.equal(starts.find(({ actor }) => actor === deepmineInstagram).input.search, "boutique hotel Lahore");

  let result;
  for (let poll = 0; poll < 8; poll += 1) {
    result = await getRun(userId, jobId);
    if (result.job.status === "completed") break;
  }
  assert.equal(result.job.status, "completed");
  assert.equal(starts.length, 6);
  assert.deepEqual(sources.map((source) => result.leads.filter(({ sourceId }) => sourceId === source).length), [1, 3, 3, 1]);
  assert.equal(result.leads.every(({ status }) => status === "Area match"), true);
  assert.equal(getJob().queuedRequests.filter(({ state }) => state === "skipped").length, 4);
  assert.equal(result.job.sourceProgress.every(({ status }) => status === "completed"), true);
  assert.deepEqual(result.job.sourceProgress.find(({ source }) => source === "instagram").searchProgress, { planned: 1, finished: 1 });
  await getRun(userId, jobId);
  assert.equal(starts.length, 6);
});

test("an empty collection finishes and a timeout does not repeat the same Instagram fallback", async (t) => {
  mockJobStorage(t);
  const token = env.apify.token;
  env.apify.token = "mock-token";
  t.after(() => { env.apify.token = token; });

  const starts = [];
  t.mock.method(globalThis, "fetch", async (value, options) => {
    const url = new URL(value);
    assert.equal(url.origin, "https://api.apify.com");
    const [, , collection, id] = url.pathname.split("/");
    if (collection === "acts") {
      assert.equal(options.method, "POST");
      starts.push(id);
      return Response.json({ data: { id } });
    }
    if (collection === "actor-runs") {
      const status = id === apifySources.instagram.actorId ? "TIMED-OUT" : "SUCCEEDED";
      return Response.json({ data: { status, defaultDatasetId: id } });
    }
    assert.equal(collection, "datasets");
    return Response.json([]);
  });

  await startRun(userId, {
    campaignId, sources, location: "Gulberg, Lahore", maxRecords: 4, keywords: ["hotel"],
  });
  let result;
  for (let poll = 0; poll < 6; poll += 1) {
    result = await getRun(userId, jobId);
    if (result.job.status === "completed") break;
  }
  assert.equal(result.job.status, "completed");
  assert.equal(result.leads.length, 0);
  assert.equal(starts.length, 6);
  assert.equal(starts.filter((actor) => actor === apifySources.instagram.actorId).length, 1);
  const instagram = result.job.sourceProgress.find(({ source }) => source === "instagram");
  assert.deepEqual(instagram.searchProgress, { planned: 1, finished: 1 });
  assert.deepEqual(instagram.issues, [
    "The primary actor returned no matches for a search, so the fallback was queued.",
    "Apify run timed out.",
  ]);
});

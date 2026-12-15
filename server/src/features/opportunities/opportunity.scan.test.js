import assert from "node:assert/strict";
import test from "node:test";
import { env } from "../../config/env.js";
import { apifySources, deepmineInstagram } from "../dataEnrichment/apifySources.js";
import { ServiceListing } from "../serviceListings/serviceListing.model.js";
import { OpportunityScan, OpportunityScraperSettings } from "./opportunity.models.js";
import { getOpportunityScan, startOpportunityScan } from "./opportunity.service.js";

const userId = "000000000000000000000001";
const serviceId = "000000000000000000000002";
const scanId = "000000000000000000000003";
const service = { _id: serviceId, name: "Video editing for restaurants", keywords: ["video editing"], locations: ["Islamabad"] };
const google = env.apify.opportunities.primaryActorId;
const linkedin = apifySources.linkedin.actorId;
const instagram = apifySources.instagram.actorId;

function mockScanStorage(t, { settings = {} } = {}) {
  let state;
  const read = () => OpportunityScan.hydrate(state);
  t.mock.method(ServiceListing, "findOne", () => ({ sort: async () => service }));
  t.mock.method(OpportunityScraperSettings, "findOne", () => ({ lean: async () => ({ actors: settings }) }));
  t.mock.method(OpportunityScan, "create", async (input) => {
    state = new OpportunityScan({ ...input, _id: scanId }).toObject();
    return read();
  });
  t.mock.method(OpportunityScan, "findOne", async () => read());
  t.mock.method(OpportunityScan, "findOneAndUpdate", async (_query, update) => {
    if (state.pollLockUntil) return null;
    Object.assign(state, update.$set);
    return read();
  });
  t.mock.method(OpportunityScan, "updateOne", async (_query, update) => Object.assign(state, update.$set));
  t.mock.method(OpportunityScan.prototype, "save", async function () {
    await this.validate();
    state = this.toObject();
    return this;
  });
  t.mock.method(OpportunityScan, "find", () => ({ select: () => ({ sort: () => ({ lean: () => ({ cursor: async function* () {} }) }) }) }));
  const token = env.apify.token;
  env.apify.token = "mock-token";
  t.after(() => { env.apify.token = token; });
}

function mockApify(t, fixtures, blocked = () => false) {
  const starts = [];
  t.mock.method(globalThis, "fetch", async (value, options) => {
    const url = new URL(value);
    assert.equal(url.origin, "https://api.apify.com");
    const [, , collection, encodedId] = url.pathname.split("/");
    const id = decodeURIComponent(encodedId);
    assert.ok(fixtures.has(id), `Unexpected request for ${id}`);
    if (collection === "acts") {
      assert.equal(options.method, "POST");
      starts.push({ id, input: JSON.parse(options.body), timeout: Number(url.searchParams.get("timeout")) });
      if (blocked(id)) return Response.json({ error: { type: "concurrent-runs-limit-exceeded" } }, { status: 402 });
      return Response.json({ data: { id, status: "RUNNING" } });
    }
    assert.equal(options.method, "GET");
    const fixture = fixtures.get(id);
    if (collection === "actor-runs") {
      return Response.json({ data: { status: fixture.status ?? "SUCCEEDED", defaultDatasetId: id } });
    }
    assert.equal(collection, "datasets");
    return Response.json(fixture.rows);
  });
  return starts;
}

const googleItem = { title: "Hiring a video editor", url: "https://example.com/jobs/video-editor", description: "Looking for video editing in Islamabad, Pakistan" };
const linkedinItem = { name: "Example Restaurant", linkedinUrl: "https://linkedin.com/company/example/", locations: [{ address: "Islamabad, Pakistan", country: "PK" }] };
const instagramItem = { url: "https://www.instagram.com/reel/abc/", caption: "Hiring a video editor in Islamabad, Pakistan" };

test("starts three sources in parallel and lets a capacity-blocked source catch up without immediately starting its fallback", async (t) => {
  mockScanStorage(t);
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  let blocked = true;
  const starts = mockApify(t, new Map([
    [google, { rows: [{ organicResults: [googleItem] }] }],
    [linkedin, { rows: [linkedinItem] }],
    [instagram, { status: "TIMED-OUT" }],
    [deepmineInstagram, { rows: [instagramItem] }],
  ]), (actor) => actor === linkedin && blocked);

  const started = await startOpportunityScan(userId, serviceId, 3);
  assert.equal(started.status, "running");
  assert.deepEqual(new Set(starts.map(({ id }) => id)), new Set([google, linkedin, instagram]));
  assert.equal(starts.length, 3);
  assert.equal(starts.find(({ id }) => id === linkedin).input.maxItems, 3);
  assert.ok(starts.find(({ id }) => id === instagram).timeout <= 300);
  assert.equal(started.sourceProgress.find(({ source }) => source === "linkedin").message, "Waiting for Apify capacity.");

  const partial = await getOpportunityScan(userId, scanId);
  assert.equal(partial.status, "running");
  assert.ok(partial.results.some(({ source }) => source === "Google Search"));
  assert.equal(starts.filter(({ id }) => id === linkedin).length, 1);
  assert.ok(starts.some(({ id }) => id === deepmineInstagram));
  assert.equal(starts.find(({ id }) => id === deepmineInstagram).input.maxResults, 3);

  now += 15_000;
  blocked = false;
  await getOpportunityScan(userId, scanId);
  const finished = await getOpportunityScan(userId, scanId);
  assert.equal(finished.status, "completed");
  assert.deepEqual(new Set(finished.results.map(({ source }) => source)), new Set(["Google Search", "LinkedIn", "Instagram"]));
  assert.equal(finished.sourceProgress.find(({ source }) => source === "instagram").fallback, true);
  assert.equal(finished.sourceProgress.find(({ source }) => source === "linkedin").message, "");
  await getOpportunityScan(userId, scanId);
  assert.equal(starts.length, 5);
});

test("tries the next actor for zero accepted results and reports raw rows excluded by checks", async (t) => {
  const linkedinFallback = apifySources.linkedin.fallbackActorIds[0];
  mockScanStorage(t, { settings: { [google]: { enabled: false },
    ...Object.fromEntries(env.apify.opportunities.fallbackActorIds.map((id) => [id, { enabled: false }])) } });
  const starts = mockApify(t, new Map([
    [linkedin, { rows: [{ ...linkedinItem, locations: [{ address: "Lahore, Pakistan", country: "PK" }] }] }],
    [linkedinFallback, { rows: [] }],
    [instagram, { rows: [] }],
    [deepmineInstagram, { rows: [] }],
  ]));

  await startOpportunityScan(userId, serviceId, 4);
  await getOpportunityScan(userId, scanId);
  const finished = await getOpportunityScan(userId, scanId);
  assert.equal(starts.length, 4);
  assert.deepEqual(starts.find(({ id }) => id === linkedinFallback).input.searchKeywords, ["restaurants"]);
  assert.equal(finished.status, "completed");
  assert.equal(finished.results.length, 0);
  assert.match(finished.sourceProgress.find(({ source }) => source === "linkedin").message, /1 result was excluded/);
  assert.match(finished.sourceProgress.find(({ source }) => source === "instagram").message, /no matching records/);
});

test("tries the Google fallback after an empty dataset and bounds retries while LinkedIn stays at capacity", async (t) => {
  const [googleFallback] = env.apify.opportunities.fallbackActorIds;
  mockScanStorage(t, { settings: { [instagram]: { enabled: false }, [deepmineInstagram]: { enabled: false } } });
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const fixtures = new Map([[google, { rows: [] }], [linkedin, { rows: [] }]]);
  if (googleFallback) fixtures.set(googleFallback, { rows: [{ organicResults: [googleItem] }] });
  const starts = mockApify(t, fixtures, (id) => id === linkedin);

  await startOpportunityScan(userId, serviceId, 3);
  await getOpportunityScan(userId, scanId);
  let current;
  for (const seconds of [15, 30, 60, 120]) {
    now += seconds * 1000;
    current = await getOpportunityScan(userId, scanId);
  }
  assert.equal(current.status, "completed");
  assert.equal(starts.filter(({ id }) => id === linkedin).length, 5);
  assert.equal(starts.length, googleFallback ? 7 : 6);
  assert.equal(current.results.length, googleFallback ? 1 : 0);
  assert.equal(current.sourceProgress.find(({ source }) => source === "linkedin").status, "failed");
});

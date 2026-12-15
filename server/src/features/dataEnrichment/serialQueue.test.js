import test from "node:test";
import assert from "node:assert/strict";
import { capacityRetryAt, completedQueueRequestCount, hasPendingQueueRequests, readyQueueRequests, sourceSearchProgress } from "./serialQueue.js";

test("starts different sources together and keeps one search per source", () => {
  const queue = [
    { key: "one", source: "linkedin", state: "running" },
    { key: "two", source: "linkedin", state: "queued" },
    { key: "three", source: "instagram", state: "queued" },
    { key: "four", source: "instagram", state: "queued" },
    { key: "five", source: "maps", state: "queued" },
    { key: "six", source: "web", state: "queued" },
  ];
  const job = { status: "running", queuedRequests: queue };
  assert.deepEqual(readyQueueRequests(job).map(({ key }) => key), ["three", "five", "six"]);
  queue[0].state = "completed";
  assert.deepEqual(readyQueueRequests(job).map(({ key }) => key), ["two", "three", "five", "six"]);
  assert.deepEqual(readyQueueRequests({ ...job, cancellingAt: new Date() }), []);
});

test("counts retried attempts as the original logical request", () => {
  const queue = [
    { key: "one", requestKey: "one", source: "maps", state: "failed" },
    { key: "retry-one", requestKey: "one", source: "maps", state: "completed" },
    { key: "two", requestKey: "two", source: "maps", state: "completed" },
    { key: "three", requestKey: "three", source: "web", state: "completed" },
  ];
  assert.equal(completedQueueRequestCount(queue, "maps"), 2);
  assert.equal(hasPendingQueueRequests(queue), false);
});

test("a source cooldown leaves other sources available and bounds automatic retries", () => {
  const start = 100_000;
  const retryAt = capacityRetryAt(0, start);
  const job = { status: "running", queuedRequests: [
    { key: "web", source: "web", state: "queued", retryAt }, { key: "instagram", source: "instagram", state: "queued" },
  ] };
  assert.equal(retryAt.getTime(), start + 15_000);
  assert.deepEqual(readyQueueRequests(job, start).map(({ key }) => key), ["instagram"]);
  assert.deepEqual(readyQueueRequests(job, retryAt.getTime()).map(({ key }) => key), ["web", "instagram"]);
  assert.equal(capacityRetryAt(3, start).getTime(), start + 120_000);
  assert.equal(capacityRetryAt(4, start), null);
});

test("a queued fallback takes the next slot for its source", () => {
  const job = { status: "running", queuedRequests: [
    { key: "new-instagram", source: "instagram", state: "queued" },
    { key: "web", source: "web", state: "queued" },
    { key: "retry-instagram", source: "instagram", state: "queued", retryOf: "expired-actor-run" },
  ] };
  assert.deepEqual(readyQueueRequests(job).map(({ key }) => key), ["retry-instagram", "web"]);
});

test("counts finished searches individually without counting retries twice", () => {
  const requests = [
    { key: "one", state: "failed" },
    { key: "two", state: "completed" },
    { key: "three", state: "running" },
  ];
  assert.deepEqual(sourceSearchProgress(requests, 3), { planned: 3, finished: 2 });
  requests.push({ key: "retry-one", requestKey: "one", state: "running" });
  assert.deepEqual(sourceSearchProgress(requests, 3), { planned: 3, finished: 1 });
  requests.at(-1).state = "completed";
  assert.deepEqual(sourceSearchProgress(requests, 4, 1), { planned: 4, finished: 3 });
});

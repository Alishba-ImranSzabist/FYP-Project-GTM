import test from "node:test";
import assert from "node:assert/strict";
import { completedQueueRequestCount, hasPendingQueueRequests, nextQueuedRequest } from "./serialQueue.js";

test("only selects the next request when there is no active run", () => {
  const queue = [
    { key: "one", state: "completed" },
    { key: "two", state: "queued" },
  ];
  assert.equal(nextQueuedRequest({ status: "running", activeRequest: "one", queuedRequests: queue }), null);
  assert.equal(nextQueuedRequest({ status: "running", queuedRequests: queue }).key, "two");
  assert.equal(nextQueuedRequest({
    status: "running", queuedRequests: [{ key: "one", state: "running" }, queue[1]],
  }), null);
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

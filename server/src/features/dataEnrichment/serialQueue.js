export const activeQueueStates = ["starting", "running", "processing"];

export function readyQueueRequests(job, now = Date.now()) {
  if (job.status !== "running" || job.cancellingAt) return [];
  const queue = job.queuedRequests ?? [];
  const busy = new Set(queue.filter(({ state }) => activeQueueStates.includes(state)).map(({ source }) => source));
  const ready = [];
  const prioritized = [...queue.filter((request) => request.retryOf), ...queue.filter((request) => !request.retryOf)];
  for (const request of prioritized) {
    if (request.state !== "queued" || busy.has(request.source)) continue;
    busy.add(request.source);
    if (!request.retryAt || new Date(request.retryAt).getTime() <= now) ready.push(request);
  }
  return ready;
}

export function capacityRetryAt(attempts = 0, now = Date.now()) {
  return attempts < 4 ? new Date(now + 15_000 * 2 ** attempts) : null;
}

export function hasPendingQueueRequests(queue = []) {
  return queue.some(({ state }) => ["queued", "starting", "running", "processing"].includes(state));
}

export function completedQueueRequestCount(queue, source) {
  return new Set(queue
    .filter((request) => request.source === source && ["completed", "skipped"].includes(request.state))
    .map((request) => request.requestKey ?? request.key)).size;
}

export function sourceSearchProgress(requests, expected, completedBeforeQueue = 0) {
  const latest = new Map(requests.map((request) => [request.requestKey ?? request.key, request]));
  const skipped = [...latest.values()].filter(({ state }) => state === "skipped").length;
  const planned = Math.max(0, expected - skipped);
  const finished = [...latest.values()].filter(({ state }) => ["completed", "failed"].includes(state)).length;
  return { planned, finished: Math.min(planned, completedBeforeQueue + finished) };
}

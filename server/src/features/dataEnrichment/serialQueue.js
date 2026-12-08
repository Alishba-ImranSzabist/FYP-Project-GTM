export function nextQueuedRequest(job) {
  const queue = job.queuedRequests ?? [];
  if (!["starting", "running"].includes(job.status) || job.activeRequest ||
      queue.some(({ state }) => ["starting", "running", "processing"].includes(state))) return null;
  return queue.find(({ state }) => state === "queued") ?? null;
}

export function hasPendingQueueRequests(queue = []) {
  return queue.some(({ state }) => ["queued", "starting", "running", "processing"].includes(state));
}

export function completedQueueRequestCount(queue, source) {
  return new Set(queue
    .filter((request) => request.source === source && request.state === "completed")
    .map((request) => request.requestKey ?? request.key)).size;
}

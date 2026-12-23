import { apolloCreditMessage, apolloCreditsExhausted, apolloPreviewKey, businessDomain, lookupApolloContacts, pollApolloMobile, startApolloMobile } from "./apollo.js";
import { getFullEnrichResult, startFullEnrich } from "./fullEnrich.js";
import { findOpenLeadsEmail } from "./openLeads.js";
import { env } from "../../config/env.js";
import { ApiError } from "../../utils/ApiError.js";
import { Campaign } from "../campaigns/campaign.model.js";
import { assertCollectionRecommendation } from "../aiRecommendations/services/recommendation.service.js";
import { DataCollectionJob, Lead, ScraperSettings } from "./dataEnrichment.models.js";
import { apifySources, businessActorIds, buildActorInputs, buildFallbackInput, deepmineInstagram, normalizeMapBusinesses, normalizeSourceBusinesses, splitLocations, startWithFallback } from "./apifySources.js";
import { activeQueueStates, capacityRetryAt, completedQueueRequestCount, hasPendingQueueRequests, readyQueueRequests, sourceSearchProgress } from "./serialQueue.js";

const FAILURE_STATES = new Set(["FAILED", "ABORTED", "TIMED-OUT"]);
const ACTOR_ACTIVE_STATES = new Set(["READY", "RUNNING", "TIMING-OUT", "ABORTING"]);
const APIFY_STATUS_ISSUES = [
  "Apify could not confirm this run's status because of an account or access error. This source is waiting.",
  "Apify could not confirm this run's status. This source is waiting.",
];
const CAPACITY_ERRORS = new Set(["concurrent-runs-limit-exceeded", "actor-memory-limit-exceeded"]);
const capacityIssue = /concurrent run limit|could not allocate enough memory/i;
const activeStatus = { $in: ["starting", "running"] };

const cooldownMinutes = 2;
const cooldownMs = cooldownMinutes * 60_000;
let mapsFailoverTestUsed = false;
const actorTimeoutSeconds = () => {
  const configured = Number(process.env.APIFY_ACTOR_TIMEOUT_SECONDS);
  return Number.isSafeInteger(configured) && configured > 0 ? configured : 900;
};
const searchTimeoutSeconds = (source) => source === "instagram" ? Math.min(300, actorTimeoutSeconds()) : actorTimeoutSeconds();
const unconfirmedStartWaitMs = () => (actorTimeoutSeconds() + 300) * 1000;

function retryActor(actors, attempt) {
  return actors.length === 1 && attempt === 1 ? actors[0] : actors[attempt];
}

const legacyActorIds = (source) => businessActorIds(source, { preferDeepmine: false });
const searchActors = (request) => request.actorPlan ?? legacyActorIds(request.source);
const prioritizedFallback = (source) => ["instagram", "linkedin"].includes(source);

export function buildSearchBatches(keywords, total) {
  const base = Math.floor(total / keywords.length);
  const remainder = total % keywords.length;
  if (remainder === 0) return [{ keywords, limit: base }];
  return [
    { keywords: keywords.slice(0, remainder), limit: base + 1 },
    { keywords: keywords.slice(remainder), limit: base },
  ];
}

export function planSourceRuns(sources, keywords, maxRecords, { rotateTerms = false } = {}) {
  const base = Math.floor(maxRecords / sources.length);
  const remainder = maxRecords % sources.length;
  let offset = 0;
  return sources.map((source, index) => {
    const limit = base + Number(index < remainder);
    const terms = Array.from({ length: Math.min(limit, keywords.length) },
      (_, termIndex) => keywords[(offset + termIndex) % keywords.length]);
    if (rotateTerms) offset += terms.length;
    return { source, limit, terms };
  });
}

export async function apify(path, body, request = fetch, { retryCapacity = true } = {}) {
  if (!env.apify.token) throw new ApiError(503, "Business discovery is unavailable until Apify is configured.");
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let response;
    try {
      response = await request(`https://api.apify.com/v2/${path}`, {
        headers: { Authorization: `Bearer ${env.apify.token}`, "Content-Type": "application/json" },
        method: body ? "POST" : "GET",
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(5000),
        redirect: "error",
      });
      if (response.ok) return await response.json();
    } catch {
      if (body) throw new ApiError(502, "Apify start was not confirmed. Check Apify Console before retrying.");
      if (attempt === 2) throw new ApiError(502, "Could not read the Apify run or dataset.");
    }
    const status = response?.status;
    const providerError = status === 402 ? await response.json().catch(() => null) : null;
    const rawType = providerError?.error?.type;
    const errorType = typeof rawType === "string" && /^[a-z0-9-]{1,80}$/.test(rawType) ? rawType : undefined;
    const capacity = body && CAPACITY_ERRORS.has(errorType);
    const transient = (capacity && retryCapacity) || status === 429 || (!body && (!response || response.ok || status >= 500));
    const retryAfter = response?.headers.get("retry-after");
    const cooldown = retryAfter ? (Number.isFinite(Number(retryAfter)) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now()) : 0;
    if (!transient || attempt === 2 || cooldown > 2000) {
      const message = errorType === "concurrent-runs-limit-exceeded"
        ? "Apify rejected the start because its concurrent run limit was reached."
        : errorType === "actor-memory-limit-exceeded"
          ? "Apify could not allocate enough memory for this run. Try again later."
          : body && status >= 500
            ? `Apify HTTP ${status}. Start was not confirmed. Check Apify Console before retrying.`
            : `Apify returned HTTP ${status}.`;
      const error = new ApiError(502, message);
      error.providerStatus = status;
      error.providerErrorType = errorType;
      console.warn("[Data collection] Apify request failed", { operation: path.split("/")[0], status, errorType });
      throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, Math.max(cooldown || 0, (capacity ? 2500 : 250) * 2 ** attempt)));
  }
}

const idPath = (id) => encodeURIComponent(id);

function safeUrl(value) {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : "";
  } catch {
    return "";
  }
}

export function normalizeBusinesses(items, limit, targetLocation = "", stats) {
  return normalizeMapBusinesses(items, limit, targetLocation, safeUrl, stats);
}

function getSourceRuns(job) {
  if (job.sourceRuns?.length) return job.sourceRuns.filter(({ source }) => Boolean(apifySources[source]));
  const runIds = job.apifyRunIds?.length ? job.apifyRunIds : [job.apifyRunId].filter(Boolean);
  if (!apifySources[job.source ?? "maps"]) return [];
  return [{
    source: job.source ?? "maps", limit: job.maxRecords,
    runIds, expectedRuns: runIds.length, status: job.status,
  }];
}

function planSearchInputs({ source, limit, terms }, location, options) {
  return splitLocations(location).flatMap((target) =>
    buildActorInputs(source, buildSearchBatches(terms.slice(0, limit), limit), target, options));
}

export function capacityRequests(job, source) {
  if (job.queuedRequests?.some((request) => request.source === source)) {
    const completed = new Set(job.queuedRequests.filter((request) => request.state === "completed")
      .map((request) => request.requestKey ?? request.key));
    const latest = new Map(job.queuedRequests.filter((request) => request.source === source)
      .map((request) => [request.requestKey ?? request.key, request]));
    return [...latest].filter(([key, request]) => !completed.has(key) && request.state === "failed" && request.capacityBlocked)
      .map(([requestKey, { input, retryOf, attempt, actorPlan }]) => ({ requestKey, input, retryOf, attempt, actorPlan }));
  }
  const entries = getSourceRuns(job);
  const entry = entries.find((item) => item.source === source);
  if (!entry?.issues?.some((issue) => capacityIssue.test(issue))) return [];
  if (entry.issues.some((issue) => /start was not confirmed|start could not be recorded|did not return a run ID/i.test(issue))) return [];
  const plan = planSourceRuns(entries.map((item) => item.source), job.keywords?.length ? job.keywords : [job.keyword], job.maxRecords, { rotateTerms: true })
    .find((item) => item.source === source);
  const inputs = planSearchInputs({ ...plan, limit: entry.limit }, job.location);
  if (inputs.length !== entry.expectedRuns || (entry.runIds?.length ?? 0) !== (entry.requests?.length ?? 0) ||
    entry.requests?.some((request) => request.retried)) return [];
  const started = [...(entry.requests ?? [])].map(({ input }) => JSON.stringify(input));
  const blocked = inputs.flatMap((input, index) => {
    const match = started.indexOf(JSON.stringify(input));
    if (match === -1) return [{ input, requestKey: `${source}:${index}` }];
    started.splice(match, 1);
    return [];
  });
  return started.length ? [] : blocked;
}

function jobView(job, sourceRuns = getSourceRuns(job)) {
  const keywords = job.keywords?.length ? job.keywords : [job.keyword].filter(Boolean);
  const queue = job.queuedRequests ?? [];
  const collecting = ["starting", "running"].includes(job.status);
  const sourceProgress = sourceRuns.map((entry) => {
    const { source, limit, status, timedOutIds, retryAfter, stats, issues } = entry;
    const requests = queue.filter((request) => request.source === source);
    const active = requests.find(({ state }) => state === "running" || state === "processing");
    const fallback = requests.find((request) => request.state === "queued" && request.retryOf);
    const queueStatus = active ? "running"
        : requests.some(({ state }) => state === "starting") ? "starting"
        : requests.some(({ state }) => state === "queued") ? "queued" : queuedSourceOutcome(queue, entry);
    const searchProgress = requests.length ? sourceSearchProgress(requests, entry.expectedRuns, entry.completedBeforeQueue) : undefined;
    return {
      source, limit, status: collecting && requests.length ? queueStatus : status, stats, searchProgress,
      issues: (issues ?? []).filter((issue) => active || !APIFY_STATUS_ISSUES.includes(issue)),
      activeSearch: active && {
        waitingForStatus: Boolean(active.statusCheckFailed), processing: active.state === "processing",
        elapsedSeconds: Math.max(0, Math.floor((Date.now() - new Date(active.startedAt ?? job.createdAt).getTime()) / 1000)),
        actor: active.actorId === deepmineInstagram ? "Deepmine" : active.actorId === apifySources.instagram.actorId ? "Apify Instagram" :
          active.actorId === apifySources.linkedin.actorId ? "HarvestAPI" : active.actorId === apifySources.linkedin.fallbackActorIds[0] ? "Deepmine" : undefined,
        fallback: Boolean(active.retryOf || active.attempt > 0),
      },
      waitingForCapacity: requests.some((request) => request.state === "queued" && request.retryAt && request.capacityAttempts),
      waitingForFallback: Boolean(fallback && !active),
      canRetry: Boolean(job.reviewRequired && ["completed", "failed"].includes(job.status) &&
        ((timedOutIds?.length && !retryAfter) || capacityRequests(job, source).length)),
    };
  });
  return {
    id: String(job._id), campaignId: String(job.campaignId), status: job.status,
    cancelling: Boolean(job.cancellingAt),
    source: sourceRuns[0].source,
    sources: sourceRuns.map(({ source }) => source),
    reviewRequired: Boolean(job.reviewRequired),
    sourceProgress,
    audienceDescription: job.audienceDescription, keywords, keyword: job.keyword ?? keywords[0], location: job.location, maxRecords: job.maxRecords,
    recordsCount: job.recordsCount,
    recoveryAt: ["completed", "failed"].includes(job.status)
      ? sourceRuns.filter(({ retryAfter, timedOutIds }) => retryAfter && timedOutIds?.length)
        .map(({ retryAfter }) => retryAfter).sort((a, b) => a - b)[0] : undefined,
    errorMessage: job.errorMessage ? (job.status === "failed"
      ? "Collection could not finish."
      : "Some searches could not finish. Available results are shown below.") : undefined,
  };
}

async function startQueuedRequest(id, request) {
  const now = new Date();
  const claimed = await DataCollectionJob.findOneAndUpdate({
    _id: id,
    status: "running", activeRequest: null, cancellingAt: null,
    $and: [
      { queuedRequests: { $elemMatch: { key: request.key, state: "queued", retryAt: request.retryAt ?? null } } },
      { queuedRequests: { $not: { $elemMatch: { source: request.source, state: { $in: activeQueueStates } } } } },
    ],
  }, { $set: {
    "queuedRequests.$[request].state": "starting",
    "queuedRequests.$[request].startedAt": now,
  } }, { arrayFilters: [{ "request.key": request.key }], returnDocument: "after" });
  if (!claimed) return;

  const actors = searchActors(request);
  const firstActor = request.retryOf ? retryActor(actors, (request.attempt ?? 0) + 1) : actors[0];
  const firstIndex = actors.indexOf(firstActor);
  const candidates = firstIndex >= 0 ? actors.slice(firstIndex) : [];
  let lastError;
  let started;
  if (!candidates.length) {
    lastError = new ApiError(502, "No configured fallback actor remains for this timed-out search.");
  } else {
    try {
      const testPrimaryTimeout = env.nodeEnv === "development" &&
        process.env.APIFY_TEST_MAPS_FAILOVER_ONCE === "1" &&
        request.source === "maps" && !mapsFailoverTestUsed && actors.length > 1;
      if (testPrimaryTimeout) mapsFailoverTestUsed = true;
      const timeout = testPrimaryTimeout ? 1 : searchTimeoutSeconds(request.source);
      started = await startWithFallback(candidates, request.input, async (candidateId, candidateInput) =>
        (await apify(`acts/${candidateId}/runs?timeout=${timeout}&waitForFinish=0`, candidateInput)).data,
      (error) => prioritizedFallback(request.source) && [400, 403, 404, 422].includes(error?.providerStatus),
      { retryOnConcurrency: false });
      if (!started.data?.id) throw new ApiError(502, "Apify start was not confirmed: no run ID was returned. Check Apify Console before retrying.");
    } catch (error) {
      lastError = error instanceof Error ? error : new ApiError(502, "Actor start failed.");
    }
  }

  if (lastError?.statusCode === 502 && /start was not confirmed/i.test(lastError.message)) {
    console.warn("[Data collection] Actor start is unconfirmed; waiting on this source", {
      jobId: id, source: request.source, error: lastError.message,
    });
    return;
  }

  if (started?.data?.id) {
    const attempt = firstIndex + started.actorIndex;
    const updated = await DataCollectionJob.findOneAndUpdate({
      _id: id,
      status: { $in: ["starting", "running"] },
      queuedRequests: { $elemMatch: { key: request.key, state: "starting" } },
      "sourceRuns.source": request.source,
    }, {
      $set: {
        "queuedRequests.$[request].state": "running",
        "queuedRequests.$[request].id": started.data.id,
        "queuedRequests.$[request].attempt": attempt,
        "queuedRequests.$[request].timeoutSeconds": started.data.options?.timeoutSecs ?? searchTimeoutSeconds(request.source),
        "queuedRequests.$[request].actorId": started.actorId,
        "queuedRequests.$[request].actorPlan": actors,
        "sourceRuns.$[source].status": "running",
      },
      $addToSet: { "sourceRuns.$[source].runIds": started.data.id },
      $push: { "sourceRuns.$[source].requests": {
        id: started.data.id, input: request.input, attempt, actorId: started.actorId, actorPlan: actors,
        requestKey: request.requestKey ?? request.key,
        ...(request.retryOf && { retried: true }),
      } },
      ...(request.retryOf && { $pull: { "sourceRuns.$[source].timedOutIds": request.retryOf } }),
    }, { arrayFilters: [{ "source.source": request.source }, { "request.key": request.key }], returnDocument: "after" });
    if (!updated) {
      console.warn("[Data collection] Actor started but its queue state could not be saved", {
        jobId: id, source: request.source, actorId: started.actorId,
      });
    }
    return;
  }

  const failureMessage = lastError?.message || "Actor start failed.";
  const blockedByCapacity = CAPACITY_ERRORS.has(lastError?.providerErrorType);
  const retryAt = blockedByCapacity && capacityRetryAt(request.capacityAttempts);
  await DataCollectionJob.updateOne({
    _id: id,
    queuedRequests: { $elemMatch: { key: request.key, state: "starting" } },
  }, {
    $set: retryAt ? {
      "queuedRequests.$[request].state": "queued", "queuedRequests.$[request].retryAt": retryAt,
      "queuedRequests.$[request].capacityAttempts": (request.capacityAttempts ?? 0) + 1,
      "sourceRuns.$[source].status": "queued",
    } : { "queuedRequests.$[request].state": "failed", "queuedRequests.$[request].error": failureMessage,
      "queuedRequests.$[request].capacityBlocked": blockedByCapacity },
    ...(!retryAt && { $addToSet: { "sourceRuns.$[source].issues": failureMessage } }),
  }, { arrayFilters: [{ "source.source": request.source }, { "request.key": request.key }] });
  if (retryAt) return;
  console.warn("[Data collection] Queued actor request failed", {
    jobId: id, source: request.source, actorId: lastError?.actorId, error: failureMessage,
  });
}

export async function startRun(userId, input) {
  if (!env.apify.token) throw new ApiError(503, "Business discovery is unavailable until Apify is configured.");
  if (!await Campaign.exists({ _id: input.campaignId, userId })) throw ApiError.notFound("Campaign not found.");
  await assertCollectionRecommendation(userId, input.campaignId);
  const { sources = [input.source ?? "maps"], ...criteria } = input;
  const settings = (await ScraperSettings.findOne({ userId }).lean())?.sources ?? {};
  const ordered = [...sources].sort((a, b) => (settings[a]?.order ?? 1) - (settings[b]?.order ?? 1));
  if (ordered.some((source) => settings[source]?.enabled === false)) {
    throw new ApiError(400, "Enable the selected sources in scraper settings before starting.");
  }
  const plans = planSourceRuns(ordered, input.keywords, input.maxRecords).map(({ source, limit, terms }) => {
    limit = Math.min(limit, settings[source]?.maxRecords ?? 1000);
    return { source, limit, inputs: planSearchInputs({ source, limit, terms }, input.location, { candidateSearch: true }) };
  });
  await DataCollectionJob.init();
  let job;
  try {
    job = await DataCollectionJob.create({
      ...criteria, userId, status: "running", reviewRequired: true,
      attemptStartedAt: new Date(),
      expiresAt: new Date(Date.now() + 24 * 60 * 60000),
      sourceRuns: plans.map(({ source, limit, inputs }) => ({
        source, limit, expectedRuns: inputs.length, status: "queued",
      })),
      queuedRequests: plans.flatMap(({ source, inputs }) => inputs.map((actorInput, index) => ({
        key: `${source}:${index}`, source, input: actorInput, state: "queued", actorPlan: businessActorIds(source),
      }))),
    });
  } catch (error) {
    if (error.code === 11000) throw ApiError.conflict("A collection is already running. Open the current run before starting another.");
    throw error;
  }

  return jobView(job);
}

async function finishJob(job, update) {
  return (await DataCollectionJob.findOneAndUpdate(
    { _id: job._id, status: activeStatus, cancellingAt: null, attemptStartedAt: job.attemptStartedAt ?? null },
    { ...update, completedAt: new Date() },
    { new: true },
  )) ?? DataCollectionJob.findById(job._id);
}

async function finishQueuedJob(job) {
  const queue = job.queuedRequests ?? [];
  if (job.activeRequest || job.cancellingAt || hasPendingQueueRequests(queue)) return job;
  const sourceRuns = job.sourceRuns.map((entry) => {
    const source = entry.toObject();
    return queue.some((request) => request.source === entry.source)
      ? { ...source, status: queuedSourceOutcome(queue, entry) } : source;
  });
  const recordsCount = job.reviewRequired
    ? sourceRuns.reduce((sum, entry) => sum + (entry.preview?.length ?? 0), 0)
    : await Lead.countDocuments({ jobId: job._id });
  const failed = !recordsCount && sourceRuns.every(({ status }) => status === "failed");
  const errorMessage = failed ? "Apify could not finish this collection. Check the runs in Apify Console."
    : sourceRuns.some(({ status }) => status !== "completed")
      ? "Some searches failed. Results from successful searches are available for review."
      : job.errorMessage;
  return finishJob(job, {
    status: failed ? "failed" : "completed", recordsCount, errorMessage, sourceRuns,
  });
}

export async function restoreSerialQueue(job) {
  if (!job.activeRequest && job.status !== "starting") return job;
  const queue = job.queuedRequests.map((request) => {
    if (!activeQueueStates.includes(request.state)) return request;
    const source = job.sourceRuns.find((entry) => entry.source === request.source);
    const recorded = [...(source?.requests ?? [])].reverse().find((item) =>
      item.requestKey === (request.requestKey ?? request.key) &&
      (request.retryOf ? item.retried && item.id !== request.retryOf : !item.retried));
    return recorded ? { ...request, state: "running", id: recorded.id, attempt: recorded.attempt } : request;
  });
  return (await DataCollectionJob.findOneAndUpdate({
    _id: job._id, status: activeStatus, activeRequest: job.activeRequest ?? null, updatedAt: job.updatedAt,
  }, { $set: { activeRequest: null, status: "running", queuedRequests: queue } },
  { returnDocument: "after" })) ?? DataCollectionJob.findById(job._id);
}

async function refreshQueuedJob(job) {
  job = await restoreSerialQueue(job);
  if (job.status !== "running" || job.cancellingAt) return job;

  const active = job.queuedRequests.filter(({ state }) => activeQueueStates.includes(state));
  // Some pre-upgrade queues already started multiple searches for the same source.
  // Read those in order so their previews and counts cannot overwrite one another.
  const bySource = new Map();
  for (const request of active) {
    const pending = bySource.get(request.source) ?? [];
    pending.push(request);
    bySource.set(request.source, pending);
  }
  const work = [...bySource.values()].map(async (requests) => {
    let current = job;
    for (const request of requests) {
      await refreshQueuedRequest(current, request);
      if (requests.length > 1) current = await DataCollectionJob.findById(job._id);
    }
  });
  work.push(...readyQueueRequests(job).map((request) => startQueuedRequest(job._id, request)));
  const results = await Promise.allSettled(work);
  const error = results.find(({ status }) => status === "rejected");
  if (error) throw error.reason;
  job = await DataCollectionJob.findById(job._id);
  return finishQueuedJob(job);
}

async function refreshQueuedRequest(job, active, { cancelling = false, knownRun } = {}) {
  const scope = { _id: job._id, status: "running", cancellingAt: cancelling ? job.cancellingAt : null };
  const requestFilter = [{ "request.key": active.key }];
  if (active.state === "starting") {
    if (Date.now() - new Date(active.startedAt ?? job.createdAt).getTime() <= unconfirmedStartWaitMs()) return;
    await DataCollectionJob.updateOne({
      ...scope,
      queuedRequests: { $elemMatch: { key: active.key, state: "starting" } },
    }, {
      $set: { "queuedRequests.$[request].state": "failed" },
      $addToSet: { "sourceRuns.$[source].issues": "Apify start was not confirmed. Check Apify Console before retrying." },
    }, { arrayFilters: [...requestFilter, { "source.source": active.source }] });
    return;
  }

  if (active.state === "processing") {
    const staleBefore = new Date(Date.now() - 2 * 60_000);
    await DataCollectionJob.updateOne({
      ...scope,
      queuedRequests: { $elemMatch: { key: active.key, state: "processing", processingAt: { $lt: staleBefore } } },
    }, { $set: { "queuedRequests.$[request].state": "running" } }, { arrayFilters: requestFilter });
    return;
  }

  if (!active.id) return;
  const sourceRun = job.sourceRuns.find(({ source }) => source === active.source);
  const timedOut = Date.now() - new Date(active.startedAt ?? job.attemptStartedAt ?? job.createdAt).getTime()
    > ((active.timeoutSeconds ?? actorTimeoutSeconds()) + 300) * 1000;
  const runResults = await Promise.allSettled([knownRun ? { data: knownRun } : apify(`actor-runs/${idPath(active.id)}`)]);
  const runResult = runResults[0];
  if (runResult.status === "rejected" || !runResult.value.data?.status) {
    const message = APIFY_STATUS_ISSUES[runResult.reason?.providerStatus === 402 ? 0 : 1];
    if (active.statusCheckFailed) return;
    await DataCollectionJob.updateOne({
      ...scope, queuedRequests: { $elemMatch: { key: active.key, state: "running" } },
    }, { $set: { "queuedRequests.$[request].statusCheckFailed": true },
      $addToSet: { "sourceRuns.$[source].issues": message } }, {
      arrayFilters: [...requestFilter, { "source.source": active.source }],
    });
    return;
  }
  const run = runResult.value.data;
  if (ACTOR_ACTIVE_STATES.has(run.status)) {
    if (active.statusCheckFailed) await DataCollectionJob.updateOne({
      ...scope, queuedRequests: { $elemMatch: { key: active.key, state: "running" } },
    }, { $unset: { "queuedRequests.$[request].statusCheckFailed": "" },
      $pull: { "sourceRuns.$[source].issues": { $in: APIFY_STATUS_ISSUES } },
    }, { arrayFilters: [...requestFilter, { "source.source": active.source }] });
    return;
  }

  const processingAt = new Date();
  const claimed = await DataCollectionJob.updateOne({
    ...scope,
    queuedRequests: { $elemMatch: { key: active.key, state: "running" } },
  }, { $set: { "queuedRequests.$[request].state": "processing", "queuedRequests.$[request].processingAt": processingAt },
    $unset: { "queuedRequests.$[request].statusCheckFailed": "" } },
  { arrayFilters: requestFilter });
  if (!claimed.matchedCount) return;

  const issues = new Set((sourceRun.issues ?? []).filter((issue) => !APIFY_STATUS_ISSUES.includes(issue)));
  let datasetItems = [];
  let successful = false;
  if (run?.status === "SUCCEEDED" && run.defaultDatasetId) {
    const requestedItems = active.source === "maps"
      ? (active.input?.searchStringsArray?.length ?? 0) * (active.input?.maxCrawledPlacesPerSearch ?? 0)
      : active.input?.maxItems ?? active.input?.searchLimit ?? 0;
    const datasetLimit = Math.min(1000, Math.max(sourceRun.limit, requestedItems,
      active.source === "web" ? 20 : active.source === "instagram" ? 3 : 0));
    try {
      const items = await apify(`datasets/${idPath(run.defaultDatasetId)}/items?limit=${datasetLimit}&clean=true`);
      if (!Array.isArray(items)) throw new ApiError(502, "Apify returned an invalid results dataset.");
      datasetItems = items;
      successful = true;
    } catch (error) {
      if (!cancelling && error?.providerStatus !== 402 && !timedOut) {
        await DataCollectionJob.updateOne({
          ...scope, queuedRequests: { $elemMatch: { key: active.key, state: "processing", processingAt } },
        }, { $set: { "queuedRequests.$[request].state": "running" } }, { arrayFilters: requestFilter });
        throw error;
      }
      issues.add("Apify dataset could not be read.");
    }
  } else if (run?.status === "SUCCEEDED") {
    issues.add("Apify finished without a dataset ID.");
  } else if (run?.status === "TIMED-OUT") {
    issues.add("Apify run timed out.");
  } else if (FAILURE_STATES.has(run?.status)) {
    issues.add(`Apify run ended with ${run.status}.`);
  } else {
    issues.add("App stopped waiting for Apify to finish.");
  }

  const source = active.source;
  const existingCount = job.reviewRequired
    ? sourceRun.preview?.length ?? 0
    : await Lead.countDocuments({ jobId: job._id, source });
  const remaining = Math.max(0, sourceRun.limit - existingCount);
  const stats = { raw: 0, duplicates: 0, skipped: 0 };
  const records = successful
    ? (source === "maps"
      ? normalizeBusinesses(datasetItems, remaining, job.location, stats)
      : normalizeSourceBusinesses(source, datasetItems, remaining, safeUrl, job.keywords ?? [job.keyword], job.location, stats))
    : [];
  let preview = sourceRun.preview;
  if (job.reviewRequired && successful) {
    const seen = new Set((preview ?? []).map(({ sourceId }) => sourceId));
    const additions = [];
    for (const record of records) {
      const sourceId = `${source}:${record.sourceId.slice(0, 1000)}`;
      if (seen.has(sourceId)) {
        stats.duplicates += 1;
        continue;
      }
      seen.add(sourceId);
      additions.push({
        ...record, name: record.name.slice(0, 240), location: record.location?.slice(0, 450),
        website: record.website?.slice(0, 1024), profileUrl: record.profileUrl.slice(0, 1024),
        branches: record.branches?.slice(0, 10).map((branch) => ({ ...branch, address: branch.address.slice(0, 300) })),
        source, sourceId,
      });
    }
    preview = [...(preview ?? []), ...additions].slice(0, sourceRun.limit);
  }
  if (!job.reviewRequired && successful && records.length) {
    await Lead.init();
    const writes = records.map((record) => {
      const sourceId = job.sourceRuns?.length ? `${source}:${record.sourceId}` : record.sourceId;
      return { updateOne: {
        filter: { jobId: job._id, sourceId },
        update: { $setOnInsert: { ...record, source, sourceId, campaignId: job.campaignId, userId: job.userId } },
        upsert: true,
      } };
    });
    try {
      await Lead.bulkWrite(writes, { ordered: false });
    } catch (error) {
      if (!error.writeErrors?.length || error.writeErrors.some(({ code }) => code !== 11000)) throw error;
    }
  }
  const transientFailure = run?.status === "FAILED" && (prioritizedFallback(source) ||
    /temporary|timeout|timed out|rate.limit|service unavailable/i.test(run.statusMessage ?? ""));
  const searchFoundNoMatches = source === "instagram" ? stats.raw === 0 : source === "linkedin" && records.length === 0;
  const retryNoMatches = successful && searchFoundNoMatches && !existingCount && (active.attempt ?? 0) === 0 &&
    !job.queuedRequests.some((request) => request.source === source && request.emptyResultFallback);
  let fallbackActors;
  if (!cancelling && (run?.status === "TIMED-OUT" || transientFailure || retryNoMatches)) {
    const actors = searchActors(active);
    const attempt = active.attempt ?? 0;
    if (retryActor(actors, attempt + 1)) {
      if (prioritizedFallback(source)) {
        fallbackActors = actors;
        if (retryNoMatches) issues.add("The primary actor returned no matches for a search, so the fallback was queued.");
      } else {
        sourceRun.timedOutIds = [...new Set([...(sourceRun.timedOutIds ?? []), active.id])];
        sourceRun.retryAfter = new Date(Date.now() + cooldownMs);
      }
    }
  }
  const searchCompleted = successful || active.emptyResultFallback;
  const finalState = searchCompleted ? "completed" : "failed";
  const reachedSourceLimit = job.reviewRequired && successful && preview.length >= sourceRun.limit;
  const queueAfter = job.queuedRequests.map((item) => {
    if (item.key === active.key) return { ...item, state: fallbackActors ? "queued" : finalState };
    if (reachedSourceLimit && item.source === source && item.state === "queued") return { ...item, state: "skipped" };
    return item;
  });
  const sourceHasPending = queueAfter.some((item) => item.source === source &&
    ["queued", "starting", "running", "processing"].includes(item.state));
  const sourceStatus = sourceHasPending ? "queued" : queuedSourceOutcome(queueAfter, sourceRun);
  const cumulativeStats = {
    raw: (sourceRun.stats?.raw ?? 0) + stats.raw,
    skipped: (sourceRun.stats?.skipped ?? 0) + stats.skipped,
    duplicates: (sourceRun.stats?.duplicates ?? 0) + stats.duplicates,
  };
  await DataCollectionJob.updateOne({
    ...scope, queuedRequests: { $elemMatch: { key: active.key, state: "processing", processingAt } },
  }, {
    $set: {
      ...(fallbackActors ? {
        "queuedRequests.$[request].state": "queued",
        "queuedRequests.$[request].retryOf": active.id,
        "queuedRequests.$[request].actorPlan": fallbackActors,
        "queuedRequests.$[request].capacityAttempts": 0,
        ...(retryNoMatches && { "queuedRequests.$[request].emptyResultFallback": true }),
      } : {
        "queuedRequests.$[request].state": finalState,
        "queuedRequests.$[request].completedAt": new Date(),
      }),
      ...(reachedSourceLimit && { "queuedRequests.$[unneeded].state": "skipped" }),
      "sourceRuns.$[source].status": sourceStatus,
      "sourceRuns.$[source].issues": [...issues],
      "sourceRuns.$[source].timedOutIds": sourceRun.timedOutIds ?? [],
      "sourceRuns.$[source].retryAfter": sourceRun.retryAfter ?? null,
      "sourceRuns.$[source].stats": cumulativeStats,
      ...(preview && { "sourceRuns.$[source].preview": preview }),
    },
    ...(fallbackActors && { $unset: {
      "queuedRequests.$[request].id": "", "queuedRequests.$[request].retryAt": "", "queuedRequests.$[request].completedAt": "",
    } }),
  }, { arrayFilters: [...requestFilter, { "source.source": source },
    ...(reachedSourceLimit ? [{ "unneeded.source": source, "unneeded.state": "queued" }] : []),
  ] });
}

async function refreshJob(job) {
  if (job.cancellingAt && ["starting", "running"].includes(job.status)) return refreshCancellation(job);
  if (job.queuedRequests) return refreshQueuedJob(job);
  const sourceRuns = getSourceRuns(job).map((entry) => entry.toObject?.() ?? entry);
  if (job.status === "starting" && Date.now() - (job.attemptStartedAt ?? job.createdAt).getTime() > 7 * 60000) {
    if (!sourceRuns.some(({ runIds }) => runIds.length)) {
      return finishJob(job, {
        status: "failed", errorMessage: "The start was not confirmed. Check Apify Console before retrying.",
        sourceRuns: sourceRuns.map((entry) => ({ ...entry, status: "failed" })),
      });
    }
    const resumed = await DataCollectionJob.findOneAndUpdate(
      { _id: job._id, status: "starting" },
      { status: "running", errorMessage: "Collection resumed using the searches that started." },
      { new: true },
    );
    if (!resumed) return DataCollectionJob.findById(job._id);
    job = resumed;
  }
  if (job.status !== "running") return job;
  const expired = Date.now() - (job.attemptStartedAt ?? job.createdAt).getTime() > (actorTimeoutSeconds() + 300) * 1000;
  const progress = await Promise.all(sourceRuns.map(async (entry) => {
    if (["completed", "partial", "failed"].includes(entry.status)) return entry;
    const runs = await Promise.allSettled(entry.runIds.map(async (id) =>
      (await apify(`actor-runs/${idPath(id)}`)).data));
    const waiting = runs.some(({ status, value, reason }) => status === "rejected"
      ? reason?.providerStatus !== 402
      : value?.status !== "SUCCEEDED" && !FAILURE_STATES.has(value?.status));
    const datasetIds = runs.flatMap(({ value }) =>
      value?.status === "SUCCEEDED" && value.defaultDatasetId ? [value.defaultDatasetId] : []);
    const actorActive = runs.some(({ value }) => ["READY", "RUNNING", "TIMING-OUT", "ABORTING"].includes(value?.status));
    if (actorActive || (waiting && !expired)) return { ...entry, status: "running" };
    const { source, limit } = entry;
    const datasets = await Promise.allSettled(datasetIds.map(async (datasetId) => {
      const datasetLimit = source === "web" ? Math.min(1000, Math.max(20, limit)) : source === "instagram" ? Math.max(3, limit) : limit;
      const path = `datasets/${idPath(datasetId)}/items?limit=${datasetLimit}&clean=true`;
      const items = await apify(path);
      if (!Array.isArray(items)) throw new ApiError(502, "Apify returned an invalid results dataset.");
      return items;
    }));
    if (!expired && datasets.some(({ status, reason }) => status === "rejected" && reason?.providerStatus !== 402)) {
      return { ...entry, status: "running" };
    }
    const timedOutIds = entry.runIds.filter((id, index) => {
      const run = runs[index].value;
      const request = entry.requests?.find((item) => item.id === id);
      const temporaryFailure = run?.status === "TIMED-OUT" ||
        (run?.status === "FAILED" && /temporary|timeout|timed out|rate.limit|service unavailable/i.test(run.statusMessage ?? ""));
      return temporaryFailure && request && retryActor(request.actorPlan ?? legacyActorIds(source), (request.attempt ?? Number(Boolean(request.retried))) + 1);
    });
    const retryAfter = timedOutIds.length ? new Date(Date.now() + cooldownMs) : null;
    const issues = new Set(entry.issues);
    if (entry.requests?.some(({ id, retried }) => retried &&
      runs[entry.runIds.indexOf(id)]?.value?.status === "TIMED-OUT")) issues.add("Retry timed out.");
    for (const run of runs) {
      if (run.status === "rejected") issues.add("Apify run status could not be read.");
      else if (FAILURE_STATES.has(run.value?.status)) issues.add(`Apify run ended with ${run.value.status}.`);
      else if (!run.value?.defaultDatasetId && run.value?.status === "SUCCEEDED") issues.add("Apify finished without a dataset ID.");
      else if (run.value?.status !== "SUCCEEDED") issues.add("App stopped waiting for Apify to finish.");
    }
    if (datasets.some(({ status }) => status === "rejected")) issues.add("Apify dataset could not be read.");
    if (issues.size) console.warn("[Data collection] Source ended with issues", { jobId: String(job._id), source, issues: [...issues] });
    const available = datasets.filter(({ status }) => status === "fulfilled");
    const status = sourceOutcome(available.length, entry.expectedRuns);
    const items = available.flatMap(({ value }) => value);
    const stats = { duplicates: 0, skipped: 0 };
    const records = source === "maps"
      ? normalizeBusinesses(items, limit, job.location, stats)
      : normalizeSourceBusinesses(source, items, limit, safeUrl, job.keywords ?? [job.keyword], job.location, stats);
    const preview = job.reviewRequired ? [...new Map([
      ...(entry.preview ?? []),
      ...records.map((record) => ({ ...record, name: record.name.slice(0, 240), location: record.location?.slice(0, 450),
        website: record.website?.slice(0, 1024), profileUrl: record.profileUrl.slice(0, 1024),
        branches: record.branches?.slice(0, 10).map((branch) => ({ ...branch, address: branch.address.slice(0, 300) })),
        source, sourceId: `${source}:${record.sourceId.slice(0, 1000)}` })),
    ].map((record) => [record.sourceId, record])).values()].slice(0, limit) : undefined;
    if (!job.reviewRequired && records.length) {
      await Lead.init();
      const writes = records.map((record) => {
        const sourceId = job.sourceRuns?.length ? `${source}:${record.sourceId}` : record.sourceId;
        return {
          updateOne: {
            filter: { jobId: job._id, sourceId },
            update: { $setOnInsert: { ...record, source, sourceId, campaignId: job.campaignId, userId: job.userId } },
            upsert: true,
          },
        };
      });
      try {
        await Lead.bulkWrite(writes, { ordered: false });
      } catch (error) {
        if (!error.writeErrors?.length || error.writeErrors.some(({ code }) => code !== 11000)) throw error;
      }
    }
    if (job.sourceRuns?.length) {
      await DataCollectionJob.updateOne({
        _id: job._id, status: "running", attemptStartedAt: job.attemptStartedAt ?? null,
        sourceRuns: { $elemMatch: { source, status: { $in: ["starting", "running"] } } },
      }, { $set: { "sourceRuns.$.status": status, ...(available.length && { "sourceRuns.$.stats": stats }), "sourceRuns.$.timedOutIds": timedOutIds, "sourceRuns.$.retryAfter": retryAfter, "sourceRuns.$.issues": [...issues], ...(preview && { "sourceRuns.$.preview": preview }) } });
    }
    return { ...entry, status, timedOutIds, retryAfter, issues: [...issues], ...(preview && { preview }) };
  }));
  if (progress.some(({ status }) => status === "running")) return DataCollectionJob.findById(job._id);
  const recordsCount = job.reviewRequired ? progress.reduce((sum, entry) => sum + (entry.preview?.length ?? 0), 0)
    : await Lead.countDocuments({ jobId: job._id });
  const failed = !recordsCount && progress.every(({ status }) => status === "failed");
  const errorMessage = failed ? "Apify could not finish this collection. Check the runs in Apify Console."
    : progress.some(({ status }) => status !== "completed") ? "Some searches failed. Results from successful searches are available for review." : job.errorMessage;
  return finishJob(job, {
    status: failed ? "failed" : "completed", recordsCount, errorMessage,
    sourceRuns: progress,
  });
}

function sourceOutcome(successes, expected) {
  if (!successes) return "failed";
  return successes < expected ? "partial" : "completed";
}

const queuedSourceOutcome = (queue, entry) => sourceOutcome(
  completedQueueRequestCount(queue, entry.source) + (entry.completedBeforeQueue ?? 0), entry.expectedRuns,
);

export async function getRun(userId, id) {
  const lookup = id
    ? await DataCollectionJob.findOne({ _id: id, userId })
    : await DataCollectionJob.findOne({ userId, status: activeStatus }).sort({ createdAt: -1, _id: -1 }) ||
      await DataCollectionJob.findOne({ userId }).sort({ createdAt: -1, _id: -1 });
  if (!lookup) {
    if (id) throw ApiError.notFound("Collection run not found.");
    return { job: null, leads: [] };
  }
  let job = id ? await refreshJob(lookup) : lookup;
  if (id && ["completed", "failed"].includes(job.status)) {
    const ready = getSourceRuns(job).find(({ retryAfter, timedOutIds }) =>
      retryAfter && retryAfter <= new Date() && timedOutIds?.length);
    if (ready) {
      try {
        await retryTimedOutSource(userId, id, ready.source);
        job = await DataCollectionJob.findById(id);
      } catch (error) {
        if (error.statusCode !== 409) throw error;
        job = await DataCollectionJob.findById(id);
      }
    }
  }
  const saved = ["running", "completed", "cancelled", "failed"].includes(job.status)
    ? await Lead.find({ jobId: job._id, userId }).sort({ _id: 1 }).lean()
    : [];
  const savedById = new Map(saved.map((lead) => [lead.sourceId, lead]));
  const records = job.reviewRequired ? getSourceRuns(job).flatMap(({ preview }) => preview ?? []) : saved;
  const leads = records.map(({ _id, sourceId: recordId, name, location, website, sourceEmail, sourcePhone, profileUrl, needsReview, locationMatch, branches, jobTitle, company, postContent, source = job.source ?? "maps" }) => ({
    id: job.reviewRequired ? recordId : String(_id), saved: !job.reviewRequired || savedById.has(recordId), name, location, website, sourceEmail, sourcePhone, profileUrl, branches, jobTitle, company, postContent, apolloReviewed: Boolean(job.apolloPreview?.[apolloPreviewKey(recordId)]), apollo: job.apolloPreview?.[apolloPreviewKey(recordId)] ?? savedById.get(recordId)?.apollo, apolloPendingSave: Boolean(job.apolloPreview?.[apolloPreviewKey(recordId)] && JSON.stringify(job.apolloPreview[apolloPreviewKey(recordId)]) !== JSON.stringify(savedById.get(recordId)?.apollo)), sourceId: source, source: apifySources[source].name,
    status: locationMatch === "area" ? "Area match" : locationMatch === "city" ? "City match" : needsReview ? "Needs review" : "Collected",
  }));
  return { job: jobView(job), leads };
}


async function refreshCancellation(job) {
  const checkAt = new Date();
  const scope = { _id: job._id, status: activeStatus, cancellingAt: job.cancellingAt };
  const claimed = await DataCollectionJob.findOneAndUpdate({ ...scope,
    $or: [{ cancelCheckAt: null }, { cancelCheckAt: { $lt: new Date(checkAt.getTime() - 60_000) } }],
  }, { $set: { cancelCheckAt: checkAt } }, { returnDocument: "after" });
  if (!claimed) return DataCollectionJob.findById(job._id);

  job = claimed;
  const ids = job.queuedRequests
    ? job.queuedRequests.filter(({ state, id }) => ['running', 'processing'].includes(state) && id).map(({ id }) => id)
    : [...new Set(getSourceRuns(job).filter(({ status }) => status === "running").flatMap(({ runIds }) => runIds))];
  const outcomes = await Promise.allSettled(ids.map(async (runId) => {
    const path = `actor-runs/${idPath(runId)}`;
    const { data: run } = await apify(path);
    if (!run?.status) throw new ApiError(502, "Apify returned no run status.");
    if (!ACTOR_ACTIVE_STATES.has(run.status)) return run;
    if (!["READY", "RUNNING"].includes(run.status)) return run;
    try {
      const { data: stopped } = await apify(`${path}/abort`, {});
      return stopped;
    } catch (error) {
      const { data: latest } = await apify(path);
      if (latest?.status && !ACTOR_ACTIVE_STATES.has(latest.status)) return latest;
      throw error;
    }
  }));
  const check = { ...scope, cancelCheckAt: checkAt };
  const denied = outcomes.some(({ status, reason }) => status === "rejected" && [401, 403].includes(reason?.providerStatus));
  if (denied) {
    await DataCollectionJob.updateOne(check, { $unset: { cancellingAt: "", cancelCheckAt: "" } });
    throw new ApiError(502, "Apify denied cancellation. Check the GTM token's permission to abort Actor runs.");
  }
  const starting = job.queuedRequests?.some((request) => request.state === "starting" &&
    checkAt.getTime() - new Date(request.startedAt ?? job.createdAt).getTime() <= unconfirmedStartWaitMs());
  if (starting || outcomes.some(({ status, value }) => status === "rejected" || !value?.status || ACTOR_ACTIVE_STATES.has(value.status))) {
    return (await DataCollectionJob.findOneAndUpdate(check, { $unset: { cancelCheckAt: "" } },
      { returnDocument: "after" })) ?? DataCollectionJob.findById(job._id);
  }
  // A source may finish between the previous poll and the cancellation click.
  // Save its completed dataset under the cancellation claim without starting any fallback.
  for (const [index, outcome] of outcomes.entries()) {
    if (outcome.value?.status !== 'SUCCEEDED' || !job.queuedRequests) continue;
    const current = await DataCollectionJob.findById(job._id);
    const request = current?.queuedRequests?.find(item => item.id === ids[index] && ['running', 'processing'].includes(item.state));
    if (!request) continue;
    if (request.state === 'processing') {
      await DataCollectionJob.updateOne({ ...check, queuedRequests: { $elemMatch: { key: request.key, state: 'processing' } } },
        { $set: { 'queuedRequests.$[request].state': 'running' } }, { arrayFilters: [{ 'request.key': request.key }] });
    }
    await refreshQueuedRequest(current, { ...request, state: 'running' }, { cancelling: true, knownRun: outcome.value });
  }
  return (await DataCollectionJob.findOneAndUpdate(check, {
    $unset: { cancellingAt: "", cancelCheckAt: "" },
    $set: {
      status: "cancelled", completedAt: new Date(), activeRequest: null,
      ...(job.sourceRuns?.length && { "sourceRuns.$[active].status": "cancelled" }),
      ...(job.queuedRequests && { "queuedRequests.$[pending].state": "cancelled" }),
    },
  }, { returnDocument: "after", arrayFilters: [
    ...(job.sourceRuns?.length ? [{ "active.status": { $in: ["starting", "queued", "running"] } }] : []),
    ...(job.queuedRequests ? [{ "pending.state": { $in: ["queued", ...activeQueueStates] } }] : []),
  ] })) ?? DataCollectionJob.findById(job._id);
}

export async function cancelRun(userId, id) {
  let job = await DataCollectionJob.findOne({ _id: id, userId });
  if (!job) throw ApiError.notFound("Collection run not found.");
  if (job.queuedRequests && job.activeRequest && !job.cancellingAt) job = await restoreSerialQueue(job);
  if (["starting", "running"].includes(job.status) && !job.cancellingAt) {
    await DataCollectionJob.updateOne({ _id: id, userId, status: activeStatus, cancellingAt: null },
      { $set: { cancellingAt: new Date() } });
  }
  return getRun(userId, id);
}

export async function enrichReviewedLeads(userId, id, ids, options) {
  const until = new Date(Date.now() + 5 * 60_000);
  const claim = await DataCollectionJob.findOneAndUpdate({ _id: id, userId, reviewRequired: true, status: { $in: ['completed', 'cancelled'] },
    $or: [{ apolloLockUntil: null }, { apolloLockUntil: { $lt: new Date() } }],
  }, { $set: { apolloLockUntil: until } }, { returnDocument: 'after' });
  if (!claim) {
    if (!await DataCollectionJob.exists({ _id: id, userId })) throw ApiError.notFound('Collection run not found.');
    throw ApiError.conflict('Wait for collection to finish or for the current Apollo lookup to complete.');
  }
  try { return await enrichApolloBatch(userId, id, ids, options); }
  finally { await DataCollectionJob.updateOne({ _id: id, userId, apolloLockUntil: until }, { $unset: { apolloLockUntil: '' } }); }
}

async function enrichApolloBatch(userId, id, ids, options) {
  const { job, leads } = await getRun(userId, id);
  if (!["completed", "cancelled"].includes(job.status) || !job.reviewRequired) {
    throw ApiError.conflict("Wait for collection to finish before enriching results.");
  }
  const selected = new Set(ids);
  const records = leads.filter((lead) => selected.has(lead.id));
  if (records.length !== selected.size) throw new ApiError(400, "Choose available results from this collection.");
  const contacts = await lookupApolloContacts(records, options, fetch, job.location ?? "");
  const updates = Object.fromEntries(records.flatMap((record, index) => {
    const contact = contacts[index];
    const { apolloMobileLookup, apolloDirectPhones, emailLookup, message, errorCode, ...fields } = contact;
    const path = `apolloPreview.${apolloPreviewKey(record.id)}`;
    return Object.entries({
      ...fields,
      ...(contact.email && { emailSource: contact.emailSource || "Apollo", emailStatus: contact.emailStatus || "verified" }),
    }).filter(([, value]) => value != null && value !== "").map(([key, value]) => [`${path}.${key}`, value])
      .concat([[`${path}.message`, message || ""], [`${path}.errorCode`, errorCode || ""]]);
  }));
  const updated = await DataCollectionJob.updateOne({ _id: id, userId, status: { $in: ["completed", "cancelled"] } }, { $set: updates });
  if (!updated.matchedCount) throw ApiError.conflict("This collection changed or expired during lookup.");
  if (options.mobile) {
    for (const [index, record] of records.entries()) {
      const path = `apolloPreview.${apolloPreviewKey(record.id)}.apolloMobileLookup`;
      const personId = contacts[index].personId;
      const owner = { _id: id, userId, [`${path}.status`]: { $nin: ["starting", "pending", "found"] } };
      if (!personId) {
        await DataCollectionJob.updateOne(owner, { $set: { [path]: {
          status: "needs-review", message: "Apollo needs a matched person for mobile lookup.",
        } } });
        continue;
      }
      const claim = await DataCollectionJob.updateOne(owner, { $set: { [path]: { status: "starting" } } });
      if (!claim.modifiedCount) continue;
      let lookup;
      try {
        lookup = await startApolloMobile(personId);
        lookup = lookup.status === "pending"
          ? { ...lookup, personId, nextPollAt: Date.now() + 15000, message: "Checking Apollo for direct numbers…" }
          : { ...lookup, message: "Apollo could not start a direct number lookup for this contact." };
      } catch (error) {
        lookup = { status: "unavailable", message: apolloCreditsExhausted(error) ? apolloCreditMessage : error.status === 403
          ? "Apollo API key or plan does not allow mobile enrichment."
          : "Apollo could not confirm the mobile lookup. Check Apollo usage before retrying." };
      }
      await DataCollectionJob.updateOne({ _id: id, userId, [`${path}.status`]: "starting" }, { $set: { [path]: lookup } });
    }
  }
  return getRun(userId, id);
}

async function refreshApolloMobile(job, userId, id, key) {
  const lookup = job.apolloPreview?.[key]?.apolloMobileLookup;
  if (lookup?.status !== "pending" || lookup.nextPollAt > Date.now()) return getRun(userId, id);
  const path = `apolloPreview.${key}.apolloMobileLookup`;
  const owner = { _id: id, userId, [`${path}.requestId`]: lookup.requestId, [`${path}.status`]: "pending" };
  const claim = await DataCollectionJob.updateOne({ ...owner, [`${path}.nextPollAt`]: lookup.nextPollAt }, {
    $set: { [`${path}.nextPollAt`]: Date.now() + 15000 },
  });
  if (!claim.modifiedCount) return getRun(userId, id);
  let result;
  try {
    result = await pollApolloMobile(lookup.requestId, lookup.personId);
  } catch (error) {
    result = !error.status || error.status === 429 || error.status >= 500
      ? { status: "pending", delay: 60 }
      : { status: "unavailable", message: error.status === 403
        ? "Apollo API key needs permission to read phone lookup results."
        : "Apollo phone lookup result is unavailable." };
  }
  const next = result.status === "pending" ? { ...lookup, nextPollAt: Date.now() + Math.max(15, result.delay) * 1000 }
    : { status: result.status, message: result.message ?? (result.status === "found"
      ? "Apollo found direct contact numbers." : "Apollo found no verified mobile or work-direct number.") };
  await DataCollectionJob.updateOne(owner, { $set: {
    [path]: next,
    ...(result.phones?.length && { [`apolloPreview.${key}.apolloDirectPhones`]: result.phones }),
  } });
  return getRun(userId, id);
}

export async function enrichBusinessEmail(userId, id, leadId, mode) {
  const job = await DataCollectionJob.findOne({ _id: id, userId, reviewRequired: true, status: { $in: ["completed", "cancelled"] } }).lean();
  if (!job) throw ApiError.notFound("Completed collection not found.");
  const record = getSourceRuns(job).flatMap(({ preview }) => preview ?? []).find(({ sourceId }) => sourceId === leadId);
  if (!record) throw ApiError.notFound("Collected lead not found.");
  const key = apolloPreviewKey(leadId);
  if (mode === "poll-apollo") return refreshApolloMobile(job, userId, id, key);
  const contactPath = `apolloPreview.${key}`;
  const runPath = `emailEnrichmentRuns.${key}`;
  const owner = { _id: id, userId };
  const saved = await Lead.findOne({ jobId: id, userId, sourceId: leadId }).select("apollo").lean();
  const previewContact = job.apolloPreview?.[key];
  const savedContact = previewContact ? {} : saved?.apollo;
  const contact = { ...saved?.apollo, ...previewContact };
  let requestId = job.emailEnrichmentRuns?.[key];
  if (mode === "poll" && (!requestId || contact.emailLookup?.status !== "pending")) return getRun(userId, id);
  if (requestId === "starting" || (mode !== "poll" && requestId)) return getRun(userId, id);

  const source = mode === "guess" ? "OpenLeads" : "FullEnrich";
  const hasEmail = Boolean(contact.email);
  const hasMobile = Boolean(contact.mobile || contact.apolloDirectPhones?.length);
  const missingField = hasEmail === hasMobile ? "both" : hasEmail ? "mobile" : "email";
  const field = mode === "poll" ? contact.emailLookup.field ?? "both"
    : mode === "fullenrich" ? missingField : "email";
  const name = String(contact.name || record.contactName || record.personName || "").trim();
  const [first, ...last] = name.split(/\s+/);
  const domain = businessDomain(record.website);
  const profile = [contact.profileUrl, record.personProfileUrl, record.profileUrl].find((url) =>
    /^https:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[\w%-]+(?:[/?#]|$)/i.test(url || ""));
  const company = contact.company || record.company || record.name;
  const outcome = async (status, message, fields = {}, clearRun = false) => {
    const changes = { ...savedContact, ...fields, emailLookup: { source, field, status, message } };
    await DataCollectionJob.updateOne({ ...owner, [runPath]: requestId ?? { $exists: false } }, {
      $set: Object.fromEntries(Object.entries(changes).map(([key, value]) => [`${contactPath}.${key}`, value])),
      ...(clearRun && { $unset: { [runPath]: 1 } }),
    });
    return getRun(userId, id);
  };
  if (mode === "guess") {
    if (hasEmail || record.sourceEmail) return outcome("skipped", "An email is already available.");
    if (!first || !last.length || !domain) return outcome("needs-review", "Guess email needs a contact’s full name and an official company domain.");
    try {
      const verification = await findOpenLeadsEmail(name, domain);
      if (!verification.email) return outcome("not-found", "OpenLeads found no email candidate.");
      if (verification.tier !== "safe") {
        return outcome("needs-review", "Review this candidate before using it.", { emailCandidate: verification.email });
      }
      return outcome("found", "OpenLeads checked this candidate.", {
        email: verification.email, emailSource: source, emailStatus: "safe", status: contact.status === "enriched" ? "enriched" : "partial",
      });
    } catch (error) { return outcome("unavailable", error.message); }
  }
  if (mode === "fullenrich-email" && hasEmail) {
    return getRun(userId, id);
  }
  if (!requestId && hasEmail && hasMobile) {
    return outcome("skipped", "A work email and direct phone are already available.");
  }
  if (!requestId && !profile && (!first || !last.length || (!domain && !company))) {
    return outcome("needs-review", "FullEnrich needs a LinkedIn person profile or a full name and company.");
  }
  if (!requestId) {
    const claim = await DataCollectionJob.updateOne({ ...owner, [runPath]: { $exists: false } }, { $set: { [runPath]: "starting",
      [`${contactPath}.emailLookup`]: { source, field, status: 'unavailable', message: 'FullEnrich start is awaiting confirmation. Check usage before another lookup if interrupted.' },
    } });
    if (!claim.matchedCount) return getRun(userId, id);
    requestId = "starting";
    let startedId;
    try {
      startedId = await startFullEnrich(profile ? { linkedin_url: profile } : {
        first_name: first, last_name: last.join(" "), ...(domain ? { domain } : { company_name: company }),
      }, field);
    } catch (error) { return outcome("unavailable", error.statusCode === 502 ? 'The FullEnrich start was not confirmed. Check usage before retrying.' : error.message, {}, error.statusCode !== 502); }
    await DataCollectionJob.updateOne({ ...owner, [runPath]: requestId }, {
      $set: {
        ...Object.fromEntries(Object.entries(savedContact ?? {}).map(([name, value]) => [`${contactPath}.${name}`, value])),
        [runPath]: startedId,
        [`${contactPath}.emailLookup`]: { source, field, status: "pending", message: "Checking FullEnrich…" },
      },
    });
    requestId = startedId;
  }
  try {
    const lookup = await getFullEnrichResult(requestId);
    if (lookup.status === "pending") return getRun(userId, id);
    const info = lookup.record?.contact_info;
    const emails = [info?.most_probable_work_email, ...(info?.work_emails || [])];
    const email = ["DELIVERABLE", "HIGH_PROBABILITY", "CATCH_ALL"].map((status) =>
      emails.find((entry) => entry?.email && entry.status === status)).find(Boolean);
    const mobile = info?.most_probable_phone;
    const foundEmail = field !== "mobile" && !hasEmail && Boolean(email);
    const foundMobile = field !== "email" && !hasMobile && Boolean(mobile?.number);
    const foundFields = [foundEmail && "a work email", foundMobile && "a direct phone"].filter(Boolean);
    if (!foundFields.length) {
      const missing = field === "mobile" ? "a direct phone" : field === "email" ? "a work email" : "a work email or direct phone";
      return outcome("not-found", `FullEnrich did not find ${missing}.`, {}, true);
    }
    return outcome("found", `FullEnrich found ${foundFields.join(" and ")}.`, {
      ...(foundEmail && {
        email: email.email, emailSource: source, emailStatus: email.status.toLowerCase().replaceAll("_", "-"),
      }),
      ...(foundMobile && {
        mobile: mobile.number, mobileSource: source,
        mobileStatus: mobile.line_status?.toLowerCase().replaceAll("_", "-"),
      }),
      status: contact.status === "enriched" ? "enriched" : "partial",
    }, true);
  } catch (error) {
    const retry = [429, 502, 503].includes(error.statusCode);
    return outcome(retry ? "pending" : "unavailable", error.message, {}, !retry);
  }
}

export async function saveCollectedLeads(userId, id, selectedIds) {
  const job = await DataCollectionJob.findOne({ _id: id, userId });
  if (!job) throw ApiError.notFound("Collection run not found.");
  if (!job.reviewRequired || !["completed", "cancelled", "failed"].includes(job.status)) {
    throw ApiError.conflict("Wait for collection to finish before saving preview results.");
  }
  const candidates = getSourceRuns(job).flatMap(({ preview }) => preview ?? []);
  const selected = selectedIds ? new Set(selectedIds) : null;
  const records = selected ? candidates.filter(({ sourceId }) => selected.has(sourceId)) : candidates;
  if (!records.length || (selected && records.length !== selected.size)) {
    throw new ApiError(400, "Choose available results from this collection before saving.");
  }
  const pinned = await DataCollectionJob.updateOne({
    _id: id, userId, $or: [{ expiresAt: { $exists: false } }, { expiresAt: { $gt: new Date() } }],
  }, { $unset: { expiresAt: 1 } });
  if (!pinned.matchedCount) throw ApiError.conflict("This collection preview has expired.");
  await Lead.init();
  try {
    await Lead.bulkWrite(records.map((record) => {
      const apollo = job.apolloPreview?.[apolloPreviewKey(record.sourceId)];
      return ({
      updateOne: {
        filter: { jobId: job._id, sourceId: record.sourceId },
        update: { $setOnInsert: { ...record, userId, campaignId: job.campaignId, jobId: job._id },
          ...(apollo && apollo.status !== "unavailable" && { $set: { apollo } }) },
        upsert: true,
      },
      });
    }), { ordered: false });
  } catch (error) {
    if (!error.writeErrors?.length || error.writeErrors.some(({ code }) => code !== 11000)) throw error;
  }
  await DataCollectionJob.updateOne({ _id: id, userId }, { $unset: { hiddenFromSavedHistory: 1 } });
  return getRun(userId, id);
}

export async function getSavedBusinessHistory(userId, page) {
  const pageSize = 20;
  const runs = await Lead.aggregate([
    { $match: { userId } },
    { $group: { _id: "$jobId", savedCount: { $sum: 1 } } },
    { $lookup: { from: DataCollectionJob.collection.name, localField: "_id", foreignField: "_id", as: "job" } },
    { $unwind: "$job" },
    { $match: { "job.userId": userId, "job.hiddenFromSavedHistory": { $ne: true } } },
    { $sort: { "job.createdAt": -1, _id: -1 } },
    { $skip: (page - 1) * pageSize },
    { $limit: pageSize + 1 },
    { $project: { savedCount: 1, createdAt: "$job.createdAt", campaignId: "$job.campaignId", keyword: "$job.keyword" } },
  ]);
  const campaigns = await Campaign.find({ userId, _id: { $in: runs.map((run) => run.campaignId) } }).select("name").lean();
  const names = new Map(campaigns.map(({ _id, name }) => [String(_id), name]));
  return {
    scans: runs.slice(0, pageSize).map(({ _id, createdAt, savedCount, campaignId, keyword }) => ({
      id: String(_id), createdAt, savedCount, title: names.get(String(campaignId)) || keyword || "Business collection",
    })),
    hasMore: runs.length > pageSize,
  };
}

export async function getSavedBusinessRun(userId, id) {
  const job = await DataCollectionJob.findOne({ _id: id, userId, hiddenFromSavedHistory: { $ne: true } }).lean();
  if (!job) throw ApiError.notFound("Saved collection not found.");
  const leads = await Lead.find({ jobId: job._id, userId }).sort({ _id: 1 }).lean();
  if (!leads.length) throw ApiError.notFound("Saved collection not found.");
  const campaign = await Campaign.findOne({ _id: job.campaignId, userId }).select("name").lean();
  return { title: campaign?.name || job.keyword || "Business collection", createdAt: job.createdAt, leads };
}

export async function removeSavedBusinessRun(userId, id) {
  const job = await DataCollectionJob.updateOne({ _id: id, userId }, { $set: { hiddenFromSavedHistory: true } });
  if (!job.matchedCount) throw ApiError.notFound("Saved collection not found.");
}

async function retryLegacyTimedOutSource(userId, id, source) {
  const job = await DataCollectionJob.findOne({ _id: id, userId, reviewRequired: true });
  const entry = job?.sourceRuns?.find((item) => item.source === source);
  if (!job || !entry?.timedOutIds?.length || !["completed", "failed"].includes(job.status)) {
    throw ApiError.conflict("This source has no timed-out searches available to retry.");
  }
  if (entry.retryAfter > new Date()) throw ApiError.conflict(`This source is cooling down for ${cooldownMinutes} minutes.`);
  let claimed;
  try {
    claimed = await DataCollectionJob.findOneAndUpdate({
      _id: id, userId, status: job.status,
      sourceRuns: { $elemMatch: { source, timedOutIds: { $in: entry.timedOutIds }, retryAfter: entry.retryAfter ?? null } },
      $or: [{ expiresAt: { $exists: false } }, { expiresAt: { $gt: new Date() } }],
    }, { $set: { status: "starting", attemptStartedAt: new Date() } }, { new: true });
  } catch (error) {
    if (error.code === 11000) throw ApiError.conflict("Another collection is already running.");
    throw error;
  }
  if (!claimed) throw ApiError.conflict("This collection changed or its preview expired.");

  const next = claimed.sourceRuns.find((item) => item.source === source).toObject();
  const retryIssues = [];
  let started = false;
  for (const oldId of next.timedOutIds) {
    const previous = next.requests.find((request) => request.id === oldId);
    const attempt = (previous?.attempt ?? Number(Boolean(previous?.retried))) + 1;
    const actor = retryActor(previous?.actorPlan ?? legacyActorIds(source), attempt);
    const input = previous?.input;
    if (!input || !actor) {
      next.timedOutIds = next.timedOutIds.filter((runId) => runId !== oldId);
      continue;
    }
    try {
      const { data } = await apify(`acts/${actor}/runs?timeout=${searchTimeoutSeconds(source)}`, buildFallbackInput(actor, input));
      if (!data?.id) throw new ApiError(502, "Retry start was not confirmed. Check Apify Console.");
      next.runIds = next.runIds.map((runId) => runId === oldId ? data.id : runId);
      next.requests = next.requests.map((request) => request.id === oldId ? { id: data.id, input, retried: true, attempt } : request);
      next.timedOutIds = next.timedOutIds.filter((runId) => runId !== oldId);
      started = true;
      await DataCollectionJob.updateOne({ _id: id, status: "starting", "sourceRuns.source": source },
        { $set: { "sourceRuns.$": { ...next, status: "running" } } });
    } catch (error) {
      retryIssues.push(error instanceof ApiError ? error.message : "Retry could not be recorded.");
      next.timedOutIds = next.timedOutIds.filter((runId) => runId !== oldId);
    }
  }
  if (retryIssues.length) console.warn("[Data collection] Retry could not start", { jobId: id, source, issues: retryIssues });
  next.issues = retryIssues;
  next.retryAfter = null;
  if (started) next.status = "running";
  const updated = await DataCollectionJob.findOneAndUpdate(
    { _id: id, status: "starting", "sourceRuns.source": source },
    { $set: { "sourceRuns.$": next, status: started ? "running" : job.status, errorMessage: retryIssues.length ? "Some searches could not restart." : "" } },
    { new: true },
  );
  return jobView(updated);
}

export async function retryTimedOutSource(userId, id, source) {
  const job = await DataCollectionJob.findOne({ _id: id, userId });
  if (!job) throw ApiError.notFound("Collection run not found.");
  if (!job.reviewRequired || !["completed", "failed"].includes(job.status)) {
    throw ApiError.conflict("This collection is no longer available for retry.");
  }
  const entry = job.sourceRuns.find((item) => item.source === source);
  if (!entry) throw ApiError.conflict("This source is unavailable for retry.");
  const blocked = capacityRequests(job, source);
  if (!job.queuedRequests && !blocked.length) return retryLegacyTimedOutSource(userId, id, source);
  if (!entry.timedOutIds?.length && !blocked.length) throw ApiError.conflict("This source has no failed searches available to retry.");
  if (entry.retryAfter > new Date()) throw ApiError.conflict(`This source is cooling down for ${cooldownMinutes} minutes.`);

  const queue = job.queuedRequests ?? [];
  const retries = (entry.timedOutIds ?? []).flatMap((oldId, index) => {
    const previous = entry.requests?.find((request) => request.id === oldId);
    const original = queue.find((request) => request.id === oldId);
    const attempt = previous?.attempt ?? 0;
    const actorPlan = previous?.actorPlan ?? original?.actorPlan ?? legacyActorIds(source);
    if (!previous?.input || !retryActor(actorPlan, attempt + 1)) return [];
    return [{
      key: `retry:${oldId}:${Date.now()}:${index}`,
      requestKey: previous.requestKey ?? original?.requestKey ?? original?.key ?? oldId,
      source, input: previous.input, attempt, actorPlan, retryOf: oldId, state: "queued",
    }];
  });
  retries.push(...blocked.map((request, index) => ({ ...request,
    key: `capacity:${source}:${Date.now()}:${index}`, source, state: "queued",
  })));
  if (!retries.length) {
    throw ApiError.conflict("No configured fallback actor remains for these timed-out searches.");
  }
  const sourceRuns = job.sourceRuns.map((item) => {
    const current = item.toObject();
    if (!job.queuedRequests) {
      current.completedBeforeQueue = item.status === "completed" ? item.expectedRuns
        : Math.max(0, item.runIds.length - (item.timedOutIds?.length ?? 0));
    }
    if (item.source === source) {
      Object.assign(current, { timedOutIds: [], retryAfter: null, status: "queued",
        issues: (current.issues ?? []).filter((issue) => !capacityIssue.test(issue)) });
    }
    return current;
  });
  let claimed;
  try {
    claimed = await DataCollectionJob.findOneAndUpdate({
      _id: id, userId, status: job.status, updatedAt: job.updatedAt,
      $or: [{ expiresAt: { $exists: false } }, { expiresAt: { $gt: new Date() } }],
    }, {
      $set: {
        status: "running",
        attemptStartedAt: new Date(),
        queuedRequests: [...queue, ...retries],
        sourceRuns,
      },
    }, { new: true });
  } catch (error) {
    if (error.code === 11000) throw ApiError.conflict("Another collection is already running.");
    throw error;
  }
  if (!claimed) throw ApiError.conflict("This collection changed or its preview expired.");

  return jobView(claimed);
}

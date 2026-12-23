import { env } from "../../config/env.js";
import { ApiError } from "../../utils/ApiError.js";
import { apify } from "../dataEnrichment/dataEnrichment.service.js";
import { businessDomain, lookupApolloContacts } from "../dataEnrichment/apollo.js";
import { findOpenLeadsEmail } from "../dataEnrichment/openLeads.js";
import { getFullEnrichResult, startFullEnrich } from "../dataEnrichment/fullEnrich.js";
import { SERVICE_STATUS } from "../serviceListings/serviceListing.constants.js";
import { ServiceListing } from "../serviceListings/serviceListing.model.js";
import { OpportunityScan, OpportunityScraperSettings } from "./opportunity.models.js";
import {
  buildGoogleSearchInput,
  buildOpportunityLinkedInInput,
  buildOpportunityInstagramInput,
  buildOpportunityQueries,
  isJobBoardSearch,
  limitOpportunitySources,
  normalizeOpportunityResults,
  normalizeLinkedInOpportunities,
  normalizeInstagramOpportunities,
  searchItems,
  readOpportunitySource,
  opportunitySearchLimits,
} from "./opportunity.discovery.js";
import { apifySources, buildFallbackInput, startWithFallback } from "../dataEnrichment/apifySources.js";
import { capacityRetryAt } from "../dataEnrichment/serialQueue.js";
import {
  crawlOfficialWebsiteContacts,
  crawlListingContacts,
  getOfficialWebsiteSearchResult,
  isEmployerWebsite,
  startOfficialWebsiteSearch,
} from "./officialContact.js";

const activeStatuses = ["starting", "running"];
const failureStatuses = new Set(["FAILED", "ABORTED", "TIMED-OUT"]);
const activeActorStatuses = new Set(["READY", "RUNNING", "ABORTING", "TIMING-OUT", "starting"]);
const terminalActorStatuses = new Set(["SUCCEEDED", ...failureStatuses]);
const pollLockMs = 90_000;
const unconfirmedStartWaitMs = () => (Math.max(60, env.apify.actorTimeoutSeconds) + 300) * 1000;
const googleActorIds = () => [
  env.apify.opportunities.primaryActorId,
  ...env.apify.opportunities.fallbackActorIds,
];
const linkedinActorIds = [apifySources.linkedin.actorId, ...apifySources.linkedin.fallbackActorIds];
const instagramActorIds = [apifySources.instagram.actorId, "deepmine~instagram-scraper"];
const sourceNames = { web: "Google Search", linkedin: "LinkedIn", instagram: "Instagram" };
const sourceOrder = Object.keys(sourceNames);
const actorIds = () => [...googleActorIds(), ...linkedinActorIds, ...instagramActorIds];
const scraperSource = (actor) => actor?.source || "web";
const sourceForActor = (actorId) => linkedinActorIds.includes(actorId) ? "linkedin" : instagramActorIds.includes(actorId) ? "instagram" : "web";

export function opportunitySourceProgress(scan) {
  return sourceOrder.map((source) => {
    const planned = (scan.scraperPlan ?? []).filter((actor) => scraperSource(actor) === source);
    const sourceRun = scan.sourceRuns?.find((run) => run.source === source);
    const activeRun = sourceRun ?? scan;
    const attempts = sourceRun?.actorAttempts ?? scan.actorAttempts.filter(({ actorId }) => sourceForActor(actorId) === source);
    const latest = attempts.at(-1);
    const sourceName = sourceNames[source];
    const found = scan.results.filter((result) => (result.source ?? "Google Search") === sourceName).length;
    let status = "not-included";
    if (sourceRun?.status === "cancelled") status = "cancelled";
    else if (sourceRun?.status === 'failed') status = 'failed';
    else if (sourceRun?.status === 'starting') status = 'queued';
    else if (sourceRun?.status === "queued") status = "queued";
    else if (sourceRun?.status === "completed") status = "completed";
    else if (latest?.status === "SUCCEEDED") status = "completed";
    else if (latest && activeRun.actorRunId === latest.runId && activeRun.status === "running") {
      status = ["READY", "starting"].includes(activeRun.actorStatus) ? "queued" : "running";
    } else if (scan.status === "cancelled" && !sourceRun && (latest || planned.length)) status = "cancelled";
    else if (latest) status = "failed";
    else if (planned.length) status = ["completed", "failed"].includes(scan.status) ? "skipped" : "queued";
    const noMatchMessage = status === "completed" && found === 0
      ? sourceRun?.stats?.raw > 0
        ? `${sourceRun.stats.raw} ${sourceRun.stats.raw === 1 ? "result was excluded" : "results were excluded"} by the service or target-location checks.`
        : "Search completed, but no matching records were returned."
      : "";
    return {
      source, status,
      found,
      actorId: latest?.actorId,
      fallback: Boolean(latest && planned.length && latest.actorId !== planned[0].actorId),
      message: sourceRun?.status === 'starting' ? sourceRun.errorMessage || 'Waiting for Apify to confirm the start.' : sourceRun?.status === "queued" ? "Waiting for Apify capacity." :
        [latest?.error, latest?.runId === activeRun.actorRunId && activeRun.pollFailures
          ? "Waiting to retry the Apify status check." : noMatchMessage].filter(Boolean).join(" "),
    };
  });
}

function publicResult(result) {
  const output = result.toObject ? result.toObject() : { ...result };
  delete output.contactLockUntil;
  if (output.contact?.fullEnrichRequests) {
    delete output.contact.fullEnrichRequests;
  }
  if (output.websiteLookup?.runId) delete output.websiteLookup.runId;
  const sourceDetails = readOpportunitySource(result);
  if (output.companyWebsite && !isEmployerWebsite(output.companyWebsite)) output.companyWebsite = "";
  for (const field of ["email", "phone"]) {
    if (sourceDetails[`${field}Source`] === "Official website" &&
      !isEmployerWebsite(sourceDetails[`${field}Url`])) {
      sourceDetails[field] = "";
      sourceDetails[`${field}Source`] = "";
      sourceDetails[`${field}Url`] = "";
    }
  }
  return { ...output, sourceDetails };
}

const asRun = (scan) => ({
  id: String(scan._id),
  serviceId: String(scan.serviceId),
  service: scan.service,
  maxRecords: scan.maxRecords,
  status: scan.status,
  cancelling: Boolean(scan.cancellingAt && activeStatuses.includes(scan.status)),
  actorId: scan.actorId,
  actorStatus: scan.actorStatus,
  actorSource: scan.sourceRuns?.find((run) => run.actorRunId === scan.actorRunId)?.source ?? scraperSource(scan.scraperPlan?.[scan.actorIndex]),
  sourceProgress: opportunitySourceProgress(scan),
  createdAt: scan.createdAt,
  updatedAt: scan.updatedAt,
  results: scan.results.filter((result) => result.saved || !isJobBoardSearch(result.sourceUrl)).map(publicResult),
  stats: scan.stats,
  errorMessage: scan.errorMessage,
});

export async function restoreKnownOpportunityContacts(scan, results) {
  if (!results.length) return results;
  const byId = new Map(results.map((result) => [result.id, result]));
  const history = OpportunityScan.find({
    _id: { $ne: scan._id },
    userId: scan.userId,
    serviceId: scan.serviceId,
    status: { $in: ["completed", "cancelled"] },
    "results.id": { $in: [...byId.keys()] },
  }).select("results").sort({ createdAt: -1 }).lean().cursor();
  for await (const previous of history) {
    for (const stored of previous.results) {
      const result = byId.get(stored.id);
      if (!result) continue;
      const known = publicResult(stored);
      if (!result.companyWebsite && known.companyWebsite) {
        result.companyWebsite = known.companyWebsite;
        result.companyWebsiteSource = known.companyWebsiteSource;
      }
      result.organizationName ||= known.organizationName;
      const source = { ...readOpportunitySource(result) };
      for (const field of ["email", "phone", "profileUrl", "personName"]) {
        if (source[field] || !known.sourceDetails[field]) continue;
        source[field] = known.sourceDetails[field];
        for (const suffix of ["Source", "Url"]) {
          if (known.sourceDetails[field + suffix]) source[field + suffix] = known.sourceDetails[field + suffix];
        }
      }
      result.sourceDetails = source;
      if (!result.contact?.name && !result.contact?.profileUrl &&
        (known.contact?.name || known.contact?.profileUrl)) {
        result.contact = {
          ...result.contact,
          name: known.contact.name,
          nameSource: known.contact.nameSource,
          profileUrl: known.contact.profileUrl,
        };
      }
      for (const field of ["email", "phone", "mobile"]) {
        if (result.contact?.[field] || !known.contact?.[field]) continue;
        result.contact = { ...result.contact, [field]: known.contact[field] };
        for (const suffix of ["Source", "Status"]) {
          if (known.contact[field + suffix]) result.contact[field + suffix] = known.contact[field + suffix];
        }
      }
    }
  }
  return results;
}

async function findActiveService(userId, serviceId) {
  const filter = { userId, status: SERVICE_STATUS.ACTIVE };
  if (serviceId) filter._id = serviceId;
  const service = await ServiceListing.findOne(filter).sort({ updatedAt: -1 });
  if (!service) {
    throw ApiError.notFound(serviceId
      ? "The selected service is not active or does not belong to your account."
      : "Activate a service before searching for opportunities.");
  }
  return service;
}

function actorRunPath(actorId, source) {
  const timeout = Math.min(source === "instagram" ? 300 : 3600, Math.max(60, env.apify.actorTimeoutSeconds));
  return `acts/${encodeURIComponent(actorId)}/runs?timeout=${timeout}&waitForFinish=0`;
}

async function launchActor(plan, scan) {
  const source = scraperSource(plan[0]);
  const maxScanRecords = scan.maxRecords ?? 50;
  const limit = scan.source ? Math.min(maxScanRecords, Math.max(3, scan.sourceLimit ?? maxScanRecords)) : maxScanRecords;
  const initialInput = source === "linkedin" ? buildOpportunityLinkedInInput(scan.service, limit) : {};
  const launched = await startWithFallback(plan.map(({ actorId }) => actorId), initialInput, async (actorId, input) => {
    const maxRecords = Math.min(limit, plan.find((actor) => actor.actorId === actorId).maxRecords ?? limit);
    const actorInput = source === "linkedin"
      ? "searchKeywords" in input
        ? { ...input, searchLocation: initialInput.locations.length > 1 ? "Pakistan" : input.searchLocation, maxResultsPerSearch: maxRecords }
        : { ...input, maxItems: maxRecords }
      : source === "instagram" ? buildOpportunityInstagramInput(scan.service, maxRecords, actorId === instagramActorIds[1])
      : buildGoogleSearchInput(scan.queries, maxRecords);
    const response = await apify(actorRunPath(actorId, source), actorInput, fetch, { retryCapacity: false });
    if (!response?.data?.id) {
      throw new ApiError(502, "Apify did not confirm the start with a run ID. Check Apify Console before retrying.");
    }
    return response.data;
  }, (error) => [400, 404, 422].includes(error?.providerStatus), { retryOnConcurrency: false });
  return {
    ...launched,
    limit: Math.min(limit, plan[launched.actorIndex].maxRecords ?? limit),
    run: launched.data,
  };
}

export async function startOpportunityScan(userId, serviceId, maxRecords = 50) {
  if (!env.apify.token) {
    throw new ApiError(503, "Opportunity discovery is unavailable until Apify is configured.");
  }

  const service = await findActiveService(userId, serviceId);
  const snapshot = {
    name: service.name,
    category: service.category || "",
    customCategory: service.customCategory || "",
    keywords: service.keywords || [],
    targetMarket: service.targetMarket || [],
    locations: service.locations || [],
  };
  const queries = buildOpportunityQueries(snapshot);
  const { actors } = await getOpportunityConfig(userId);
  const scraperPlan = actors.filter(({ preferences }) => preferences.enabled)
    .sort((a, b) => sourceOrder.indexOf(a.source) - sourceOrder.indexOf(b.source) || a.preferences.order - b.preferences.order)
    .map(({ actorId, source, preferences }) => ({ actorId, source, maxRecords: Math.min(maxRecords, preferences.maxRecords) }));
  if (!scraperPlan.length) throw new ApiError(400, "Enable at least one Apify scraper before starting a scan.");
  const sources = [...new Set(scraperPlan.map(scraperSource))];
  if (maxRecords < sources.length) throw ApiError.badRequest('Allow at least one record per enabled discovery source.');
  let scan;
  const pollLockUntil = new Date(Date.now() + pollLockMs);
  try {
    scan = await OpportunityScan.create({
      userId,
      serviceId: service._id,
      service: snapshot,
      queries,
      maxRecords,
      scraperPlan,
      sourceRuns: sources.map((source, index) => ({
        source, status: 'starting', stats: {}, actorAttempts: [],
        sourceLimit: Math.floor(maxRecords / sources.length) + Number(index < maxRecords % sources.length),
      })),
      status: "starting",
      actorStatus: "starting",
      pollLockUntil,
    });
  } catch (error) {
    if (error?.code === 11000) {
      throw ApiError.conflict("An opportunity scan is already running for your account.");
    }
    throw error;
  }

  try {
    await updateParallelSources(scan, (run) => launchNextActor(run, 0));
    if (scan.status === "failed") throw new ApiError(502, scan.errorMessage);
    await scan.save();
  } catch (error) {
    // If persistence failed after a paid start, keep the durable start claim for recovery.
    if (scan.status === 'failed') {
      scan.actorStatus = 'FAILED';
      scan.errorMessage = error.message || 'Could not start the opportunity scan.';
      await scan.save();
    }
    throw error;
  } finally {
    await OpportunityScan.updateOne({ _id: scan._id, userId, pollLockUntil }, { $set: { pollLockUntil: null } });
  }
  const current = await OpportunityScan.findOne({ _id: scan._id, userId });
  return current?.cancellingAt ? withLatestStatus(userId, current) : asRun(current ?? scan);
}

export async function getOpportunityConfig(userId) {
  const [primaryActorId, ...fallbackActorIds] = googleActorIds();
  const saved = (await OpportunityScraperSettings.findOne({ userId }).lean())?.actors || {};
  const actors = actorIds().map((actorId, index) => {
    const source = sourceForActor(actorId);
    const exampleService = { name: "Video editing for restaurants", locations: ["Karachi"] };
    const name = source === "linkedin"
      ? actorId === apifySources.linkedin.actorId ? "HarvestAPI LinkedIn Company Search" : "Deepmine LinkedIn Company Search"
      : source === "instagram"
      ? actorId === instagramActorIds[0] ? "Apify Instagram Scraper" : "Deepmine Instagram Scraper"
      : actorId.startsWith("apify~") ? "Apify Google Search Scraper" : "EIV Google Search Scraper";
    return {
      actorId, name, source,
      preferences: saved[actorId] || { name, enabled: true, order: index + 1, maxRecords: opportunitySearchLimits.maxResults },
      exampleInput: source === "linkedin"
        ? buildFallbackInput(actorId, buildOpportunityLinkedInInput(exampleService, 20))
        : source === "instagram" ? buildOpportunityInstagramInput(exampleService, 20, actorId === instagramActorIds[1])
        : buildGoogleSearchInput(['"graphic designer" hiring "Karachi"']),
    };
  });
  return {
    primaryActorId,
    fallbackActorIds,
    actors,
    apifyConfigured: Boolean(env.apify.token),
    countryCode: "pk",
    languageCode: "en",
    ...opportunitySearchLimits,
  };
}

export async function saveOpportunityScraperSettings(userId, actors) {
  const ids = actorIds();
  if (Object.keys(actors).length !== ids.length || ids.some((id) => !Object.hasOwn(actors, id))) {
    throw new ApiError(400, "Settings must include the configured Google Search, LinkedIn, and Instagram actors.");
  }
  await OpportunityScraperSettings.updateOne({ userId }, { $set: { actors } }, { upsert: true });
}

const scanPlan = (scan) => scan.scraperPlan || googleActorIds().map((actorId) => ({ actorId }));

async function updateParallelSources(scan, update, { cancelling = false } = {}) {
  const updated = await Promise.all(scan.sourceRuns.map(async (state) => {
    const { source } = state;
    const run = {
      ...state,
      sourceLimit: state.sourceLimit ?? state.maxRecords,
      stats: { ...state.stats },
      actorAttempts: state.actorAttempts.map((attempt) => ({ ...attempt })),
      _id: scan._id,
      userId: scan.userId,
      serviceId: scan.serviceId,
      service: scan.service,
      queries: scan.queries,
      maxRecords: scan.maxRecords,
      scraperPlan: scan.scraperPlan.filter((actor) => scraperSource(actor) === source),
      results: scan.results.filter((result) => (result.source ?? "Google Search") === sourceNames[source]),
    };
    // Persist each actor's start claim and acknowledgement while other sources launch.
    // A restart must never start the same unknown paid Actor run a second time.
    run.persistStart = async () => {
      const { _id, userId, serviceId, service, queries, scraperPlan, results, persistStart, ...sourceState } = run;
      const saved = await OpportunityScan.updateOne({ _id, userId, pollLockUntil: scan.pollLockUntil },
        { $set: { 'sourceRuns.$[source]': sourceState } }, { arrayFilters: [{ 'source.source': source }] });
      if (saved.matchedCount === 0) throw new Error('The opportunity scan lock changed before its actor state could be saved.');
    };
    if (cancelling) {
      await update(run);
    } else if (run.status === "queued" && run.retryAt <= Date.now()) {
      await launchNextActor(run, run.retryFrom);
    } else if (run.status === "starting" || run.status === "running") {
      await update(run);
    }
    const { _id, userId, serviceId, service, queries, scraperPlan, results, persistStart, ...nextState } = run;
    return { state: nextState, results };
  }));
  scan.sourceRuns = updated.map(({ state }) => state);
  scan.actorAttempts = scan.sourceRuns.flatMap(({ actorAttempts }) => actorAttempts);
  scan.results = limitOpportunitySources(updated.flatMap(({ results }) => results), scan.maxRecords ?? 50);
  for (const field of ["duplicates", "incomplete", "invalidSkipped"]) {
    scan.stats[field] = scan.sourceRuns.reduce((total, { stats }) => total + (stats[field] ?? 0), 0);
  }
  const active = scan.sourceRuns.find(({ status }) => status === "running") ??
    scan.sourceRuns.find(({ status }) => status === "queued" || status === 'starting');
  const failed = scan.sourceRuns.filter(({ status }) => status === "failed");
  scan.status = active ? "running" : failed.length === scan.sourceRuns.length ? "failed" : "completed";
  scan.actorId = active?.actorId ?? "";
  scan.actorRunId = active?.actorRunId ?? "";
  scan.actorStatus = active?.actorStatus ?? (active ? "READY" : scan.status === "failed" ? "FAILED" : "SUCCEEDED");
  scan.errorMessage = scan.sourceRuns.find(run => run.status === 'starting' && run.errorMessage)?.errorMessage ||
    (failed.length ? `${failed.map(({ source }) => sourceNames[source]).join(", ")} could not complete.` : "");
}

async function launchNextActor(scan, from) {
  const plan = scanPlan(scan);
  let index = from;
  while (index < plan.length) {
    // The cancellation request can arrive while a poll is fetching a dataset.
    if (await OpportunityScan.exists({ _id: scan._id, userId: scan.userId, cancellingAt: { $ne: null } })) {
      scan.status = "running";
      scan.actorRunId = "";
      return;
    }
    const source = scraperSource(plan[index]);
    let end = index + 1;
    while (end < plan.length && scraperSource(plan[end]) === source) end += 1;
    try {
      if (scan.persistStart) {
        scan.status = 'starting';
        scan.actorRunId = '';
        scan.startUnconfirmedAt = Date.now();
        scan.startFrom = index;
        await scan.persistStart();
      }
      const launched = await launchActor(plan.slice(index, end), scan);
      scan.actorId = launched.actorId;
      scan.actorIndex = index + launched.actorIndex;
      scan.actorRunId = launched.run.id;
      scan.actorLimit = launched.limit;
      scan.pollFailures = 0;
      scan.actorStatus = launched.run.status || "READY";
      scan.startRetries = 0;
      scan.retryAt = undefined;
      scan.retryFrom = undefined;
      scan.status = "running";
      scan.actorAttempts.push({ actorId: launched.actorId, runId: launched.run.id, status: scan.actorStatus });
      delete scan.startUnconfirmedAt;
      delete scan.startFrom;
      if (scan.persistStart) await scan.persistStart();
      return;
    } catch (error) {
      if (!error.statusCode) throw error;
      const message = error.message?.slice(0, 500) || "Could not start this Apify source.";
      if (scan.persistStart && /start was not confirmed|did not confirm the start/i.test(message)) {
        scan.errorMessage = 'Apify did not confirm the start. Waiting before another search can be started.';
        await scan.persistStart();
        return;
      }
      delete scan.startUnconfirmedAt;
      delete scan.startFrom;
      const atCapacity = ["concurrent-runs-limit-exceeded", "actor-memory-limit-exceeded"].includes(error.providerErrorType);
      const retryAt = scan.source && atCapacity && capacityRetryAt(scan.startRetries);
      if (retryAt) {
        scan.startRetries = (scan.startRetries ?? 0) + 1;
        scan.retryAt = retryAt.getTime();
        const blockedIndex = plan.findIndex(({ actorId }) => actorId === error.actorId);
        scan.retryFrom = Math.max(index, blockedIndex);
        scan.status = "queued";
        scan.actorId = "";
        scan.actorRunId = "";
        scan.actorStatus = "READY";
        return;
      }
      scan.actorAttempts.push({ actorId: error.actorId || plan[index].actorId, status: "FAILED", error: message });
      index = end;
    }
  }
  const succeeded = scan.actorAttempts.filter(({ status }) => status === "SUCCEEDED");
  scan.status = succeeded.length ? "completed" : "failed";
  const failedSources = new Set(scan.actorAttempts.filter(({ error }) => error)
    .map(({ actorId }) => sourceNames[sourceForActor(actorId)]));
  for (const { actorId } of succeeded) failedSources.delete(sourceNames[sourceForActor(actorId)]);
  scan.errorMessage = failedSources.size ? `${[...failedSources].join(" and ")} could not complete.` : "";
}

async function syncActorRun(scan, { actorRun: knownRun, cancelling = false } = {}) {
  const actorRun = knownRun ?? (await apify(`actor-runs/${encodeURIComponent(scan.actorRunId)}`))?.data;
  if (!actorRun?.status) throw new ApiError(502, "Apify returned an invalid actor-run status.");
  scan.actorStatus = actorRun.status;

  if (actorRun.status === "SUCCEEDED") {
    if (!actorRun.defaultDatasetId) {
      if (cancelling) throw new ApiError(502, "The completed Apify run did not include a dataset.");
      return failActorRun(scan, "The completed Apify run did not include a dataset.");
    }
    const datasetResponse = await apify(
      `datasets/${encodeURIComponent(actorRun.defaultDatasetId)}/items?clean=true&limit=1000`,
    );
    const rows = Array.isArray(datasetResponse) ? datasetResponse : datasetResponse?.data;
    if (!Array.isArray(rows)) {
      if (cancelling) throw new ApiError(502, "Apify returned an invalid results dataset.");
      return failActorRun(scan, "Apify returned an invalid results dataset.");
    }

    const plan = scanPlan(scan);
    const source = scraperSource(plan[scan.actorIndex]);
    const totalLimit = scan.maxRecords ?? 50;
    const maxRecords = Math.min(scan.actorLimit ?? plan[scan.actorIndex]?.maxRecords ?? 50, totalLimit);
    const normalized = source === "linkedin"
      ? normalizeLinkedInOpportunities(rows, scan.service, maxRecords)
      : source === "instagram" ? normalizeInstagramOpportunities(rows, scan.service, maxRecords, scan.actorId === instagramActorIds[1])
      : normalizeOpportunityResults(rows, scan.service, maxRecords);
    if (scan.source) {
      const raw = source === "web" ? searchItems(rows).length : rows.length;
      scan.stats.raw = (scan.stats.raw ?? 0) + raw;
    } else if (scan.sourceRuns?.length) {
      scan.sourceRuns = scan.sourceRuns.map((item) => item.source === source
        ? { ...item, stats: { ...item.stats, raw: (item.stats?.raw ?? 0) + rows.length } }
        : item);
    }
    const known = await restoreKnownOpportunityContacts(scan, normalized.results);
    const results = new Map(scan.results.map((result) => [result.id, result]));
    for (const result of known) {
      if (results.has(result.id)) normalized.stats.duplicates += 1;
      else results.set(result.id, result);
    }
    scan.results = limitOpportunitySources([...results.values()], totalLimit);
    for (const field of ["duplicates", "incomplete", "invalidSkipped"]) {
      scan.stats[field] = (scan.stats[field] ?? 0) + normalized.stats[field];
    }
    const attempt = scan.actorAttempts.at(-1);
    if (attempt) attempt.status = "SUCCEEDED";
    if (cancelling) {
      scan.status = "completed";
      return;
    }
    let next = scan.actorIndex + 1;
    if (normalized.results.length) {
      while (next < plan.length && scraperSource(plan[next]) === source) next += 1;
    }
    await launchNextActor(scan, next);
    return;
  }

  if (failureStatuses.has(actorRun.status)) {
    return failActorRun(scan, `Apify run ended with ${actorRun.status}.`);
  }

  if (actorRun.status === "READY" || actorRun.status === "RUNNING") {
    scan.status = "running";
    return;
  }

  if (actorRun.status === "ABORTING" || actorRun.status === "TIMING-OUT") {
    scan.status = "running";
    return;
  }

  return failActorRun(scan, `Apify ended the run with an unsupported status: ${actorRun.status}.`);
}

async function failActorRun(scan, message) {
  const attempt = scan.actorAttempts.at(-1);
  if (attempt) {
    attempt.status = failureStatuses.has(scan.actorStatus) ? scan.actorStatus : "FAILED";
    attempt.error = message;
  }
  await launchNextActor(scan, scan.actorIndex + 1);
}

async function stopApifyActor(runId) {
  const path = `actor-runs/${encodeURIComponent(runId)}`;
  const { data: run } = await apify(path);
  if (!run?.status) throw new ApiError(502, "Apify returned no run status.");
  if (!["READY", "RUNNING"].includes(run.status)) return run;
  try {
    const { data: stopped } = await apify(`${path}/abort`, {});
    return stopped;
  } catch (error) {
    const { data: latest } = await apify(path);
    if (terminalActorStatuses.has(latest?.status)) return latest;
    throw error;
  }
}

async function refreshCancellation(scan) {
  const runIds = new Set();
  for (const run of scan.sourceRuns?.length ? scan.sourceRuns : [scan]) {
    if (activeStatuses.includes(run.status) && run.actorRunId) runIds.add(run.actorRunId);
    for (const attempt of run.actorAttempts ?? []) {
      if (attempt.runId && (activeActorStatuses.has(attempt.status) || attempt.error === "Could not read the Apify run status.")) {
        runIds.add(attempt.runId);
      }
    }
  }
  const ids = [...runIds];
  const outcomes = await Promise.allSettled(ids.map(stopApifyActor));
  const denied = outcomes.some(({ status, reason }) => status === "rejected" && [401, 403].includes(reason?.providerStatus));
  if (outcomes.some(({ status, value }) => status === "rejected" || !terminalActorStatuses.has(value?.status))) {
    scan.errorMessage = denied
      ? "Apify denied cancellation. Ask an administrator to check the token's Actor run permissions."
      : "Waiting for Apify to confirm cancellation. The system will check again.";
    return;
  }
  const uncertain = scan.sourceRuns?.some(run => run.startUnconfirmedAt && Date.now() - run.startUnconfirmedAt < unconfirmedStartWaitMs()) ||
    (!scan.sourceRuns?.length && scan.status === 'starting' && !scan.actorRunId && Date.now() - new Date(scan.createdAt).getTime() < unconfirmedStartWaitMs());
  if (uncertain) {
    scan.errorMessage = 'Waiting for the unconfirmed Apify start to expire. Check the Apify Console if needed.';
    return;
  }

  const stoppedRuns = new Map(ids.map((id, index) => [id, outcomes[index].value]));
  const unavailableDatasets = [];
  async function finishSource(run) {
    const needsStopping = [...activeStatuses, "queued"].includes(run.status);
    const actorRun = stoppedRuns.get(run.actorRunId);
    if (needsStopping && actorRun?.status === "SUCCEEDED") {
      try {
        await syncActorRun(run, { actorRun, cancelling: true });
      } catch {
        unavailableDatasets.push(sourceNames[run.source ?? scraperSource(run.scraperPlan?.[run.actorIndex])]);
      }
    }
    if ([...activeStatuses, "queued"].includes(run.status)) {
      run.status = "cancelled";
      run.actorStatus = actorRun?.status || "ABORTED";
      run.actorRunId = "";
    }
    for (const attempt of run.actorAttempts ?? []) {
      const stopped = stoppedRuns.get(attempt.runId);
      if (stopped) attempt.status = stopped.status;
    }
  }
  if (scan.sourceRuns?.length) await updateParallelSources(scan, finishSource, { cancelling: true });
  else await finishSource(scan);
  scan.status = "cancelled";
  scan.actorStatus = "ABORTED";
  scan.actorRunId = "";
  scan.cancellingAt = null;
  scan.errorMessage = unavailableDatasets.length
    ? `Scan cancelled. Could not retrieve completed results from ${unavailableDatasets.join(", ")}. Previously collected results are available.`
    : "";
}

async function syncWithPollLock(userId, scan) {
  const now = new Date();
  const locked = await OpportunityScan.findOneAndUpdate(
    {
      _id: scan._id,
      userId,
      status: { $in: activeStatuses },
      $or: [
        { pollLockUntil: null },
        { pollLockUntil: { $exists: false } },
        { pollLockUntil: { $lt: now } },
      ],
    },
    { $set: { pollLockUntil: new Date(now.getTime() + pollLockMs) } },
    { new: true },
  );
  if (!locked) return OpportunityScan.findOne({ _id: scan._id, userId });

  try {
    if (locked.cancellingAt) await refreshCancellation(locked);
    else if (locked.sourceRuns?.length) await updateParallelSources(locked, syncSourceWithRetry);
    else await syncSourceWithRetry(locked);
    await locked.save();
  } finally {
    await OpportunityScan.updateOne(
      { _id: locked._id, userId, pollLockUntil: locked.pollLockUntil },
      { $set: { pollLockUntil: null } },
    );
  }
  const current = await OpportunityScan.findOne({ _id: scan._id, userId });
  // A cancel request waiting for this poll's lock can proceed immediately now.
  if (!locked.cancellingAt && current?.cancellingAt && activeStatuses.includes(current.status)) {
    return syncWithPollLock(userId, current);
  }
  return current;
}

async function syncSourceWithRetry(locked) {
    if (locked.status === 'starting' && !locked.actorRunId) {
      if (locked.startUnconfirmedAt && Date.now() - locked.startUnconfirmedAt < unconfirmedStartWaitMs()) return;
      if (locked.startUnconfirmedAt || !locked.persistStart) {
        locked.status = 'failed';
        locked.actorStatus = 'FAILED';
        locked.errorMessage = 'Apify start was not confirmed. Check the Apify Console before retrying.';
        return;
      }
      return launchNextActor(locked, locked.startFrom ?? 0);
    }
    try {
      await syncActorRun(locked);
      locked.pollFailures = 0;
    } catch (error) {
      if (!error.statusCode) throw error;
      locked.pollFailures = (locked.pollFailures ?? 0) + 1;
      if ([404, 410].includes(error.providerStatus) || locked.pollFailures >= 3) {
        if (locked.actorStatus === "SUCCEEDED") {
          await failActorRun(locked, "Could not read the completed Apify dataset.");
        } else {
          // A read failure cannot establish that the actor has stopped.
          // Keep the collected results and continue with the other source.
          const plan = scanPlan(locked);
          const source = scraperSource(plan[locked.actorIndex]);
          const attempt = locked.actorAttempts.at(-1);
          if (attempt) {
            attempt.status = "FAILED";
            attempt.error = "Could not read the Apify run status.";
          }
          let next = locked.actorIndex + 1;
          while (next < plan.length && scraperSource(plan[next]) === source) next += 1;
          await launchNextActor(locked, next);
        }
      }
    }
}

async function withLatestStatus(userId, scan) {
  if (!scan) return null;
  const current = activeStatuses.includes(scan.status)
    ? await syncWithPollLock(userId, scan) : scan;
  return current ? asRun(current) : null;
}

export async function getOpportunityScan(userId, runId) {
  const scan = await OpportunityScan.findOne({ _id: runId, userId });
  if (!scan) throw ApiError.notFound("Opportunity scan not found.");
  return withLatestStatus(userId, scan);
}

export async function cancelOpportunityScan(userId, runId) {
  const scan = await OpportunityScan.findOne({ _id: runId, userId });
  if (!scan) throw ApiError.notFound("Opportunity scan not found.");
  if (activeStatuses.includes(scan.status) && !scan.cancellingAt) {
    await OpportunityScan.updateOne({ _id: runId, userId, status: { $in: activeStatuses }, cancellingAt: null },
      { $set: { cancellingAt: new Date() } });
  }
  return getOpportunityScan(userId, runId);
}

export async function getLatestOpportunityScan(userId, serviceId) {
  const filter = { userId };
  if (serviceId) filter.serviceId = serviceId;
  const scan = await OpportunityScan.findOne({ ...filter, status: { $in: activeStatuses } })
    .sort({ createdAt: -1 }) ||
    await OpportunityScan.findOne(filter).sort({ createdAt: -1 });
  return withLatestStatus(userId, scan);
}

export async function getSavedOpportunityHistory(userId, page) {
  const pageSize = 20;
  const scans = await OpportunityScan.aggregate([
    { $match: { userId, "results.saved": true } },
    { $sort: { createdAt: -1, _id: -1 } },
    { $skip: (page - 1) * pageSize },
    { $limit: pageSize + 1 },
    { $project: { createdAt: 1, service: 1, savedCount: {
      $size: { $filter: { input: "$results", cond: { $eq: ["$$this.saved", true] } } },
    } } },
  ]);
  return { scans: scans.slice(0, pageSize).map(({ _id, ...scan }) => ({ id: String(_id), ...scan })), hasMore: scans.length > pageSize };
}

export async function getSavedOpportunityRun(userId, runId) {
  const scan = await OpportunityScan.findOne({ _id: runId, userId, "results.saved": true }).lean();
  if (!scan) throw ApiError.notFound("Saved scan not found.");
  return asRun({ ...scan, results: scan.results.filter(({ saved }) => saved) });
}

export async function removeSavedOpportunityRun(userId, runId) {
  const scan = await OpportunityScan.findOneAndUpdate(
    { _id: runId, userId },
    { $set: { "results.$[result].saved": false } },
    { arrayFilters: [{ "result.saved": true }], returnDocument: "after" },
  );
  if (!scan) throw ApiError.notFound("Saved scan not found.");
  return asRun(scan);
}

export async function setOpportunitySaved(userId, runId, resultId, saved) {
  const scan = await OpportunityScan.findOneAndUpdate({ _id: runId, userId, status: { $in: ['completed', 'cancelled'] }, 'results.id': resultId },
    { $set: { 'results.$[result].saved': saved } }, { arrayFilters: [{ 'result.id': resultId }], returnDocument: 'after' });
  if (!scan) throw ApiError.notFound("Opportunity scan not found.");
  const result = scan.results.find((item) => item.id === resultId);
  if (!result) throw ApiError.notFound("Opportunity result not found.");
  return { run: asRun(scan), result };
}

export async function saveSelectedOpportunities(userId, runId, resultIds) {
  const ids = [...new Set(resultIds)];
  const scan = await OpportunityScan.findOneAndUpdate(
    { _id: runId, userId, status: { $in: ["completed", "cancelled"] }, "results.id": { $all: ids } },
    { $set: { "results.$[result].saved": true } },
    { arrayFilters: [{ "result.id": { $in: ids } }], returnDocument: "after" },
  );
  if (!scan) throw ApiError.notFound("One or more selected opportunities were not found in this completed scan.");
  return { run: asRun(scan), savedCount: ids.length };
}

async function discoverOfficialCompanyContact(scan, result, companyName) {
  let websiteLookup = result.websiteLookup || null;
  if (!result.companyWebsite && companyName &&
    (!websiteLookup || websiteLookup.status === "unavailable" ||
      (websiteLookup.status !== "pending" && !websiteLookup.includesRepostSearch))) {
    try {
      const started = await startOfficialWebsiteSearch(companyName, result.location, apify, result.name);
      if (started) {
        websiteLookup = {
          status: "pending",
          runId: started.runId,
          actorId: started.actorId,
          includesRepostSearch: true,
          message: "Searching for the official company website and public job reposts.",
        };
        result.websiteLookup = websiteLookup;
        result.markModified("websiteLookup");
        await scan.save();
      }
    } catch (error) {
      console.warn("[Opportunities] Official website search failed", error.message);
      websiteLookup = {
        status: "unavailable",
        message: error.message || "Could not search for the official company website.",
      };
      result.websiteLookup = websiteLookup;
    }
  }

  if (!result.companyWebsite && websiteLookup?.status === "pending" && websiteLookup.runId) {
    let actorFailed = false;
    try {
      const search = await getOfficialWebsiteSearchResult(websiteLookup.runId, companyName, apify, result);
      if (search.status === "pending") {
        websiteLookup = {
          ...websiteLookup,
          message: "The website search is still running. Check this lead again shortly.",
        };
      } else if (search.status === "actor-failed") {
        actorFailed = true;
        const fallback = await startOfficialWebsiteSearch(
          companyName, result.location, apify, result.name, websiteLookup.actorId,
        );
        websiteLookup = fallback
          ? { ...websiteLookup, ...fallback, message: "The first search did not finish. Checking with the fallback scraper." }
          : { status: "failed", includesRepostSearch: true, message: `Website search ended with ${search.actorStatus}. Add the employer's official website to check its public contact details.` };
      } else {
        websiteLookup = {
          status: search.status,
          candidates: search.candidates,
          includesRepostSearch: websiteLookup.includesRepostSearch,
          ...(search.message && { message: search.message }),
        };
        if (search.repostUrl) {
          websiteLookup.repostUrl = search.repostUrl;
          const source = readOpportunitySource(result);
          if (!source.email || !source.phone) {
            const repost = await crawlListingContacts(search.repostUrl).catch(() => null);
            const email = repost?.emails[0];
            const phone = repost?.phones[0];
            result.sourceDetails = {
              ...source,
              ...(!source.email && email && { email: email.value, emailUrl: email.sourceUrl, emailSource: "Public job repost" }),
              ...(!source.phone && phone && { phone: phone.value, phoneUrl: phone.sourceUrl, phoneSource: "Public job repost" }),
            };
          }
        }
        if (search.status === "found") {
          result.companyWebsite = search.website;
          result.companyWebsiteSource = "Apify Google Search";
          websiteLookup.message = "Found a likely official company website from Google Search.";
        } else if (search.status === "needs-review") {
          websiteLookup.message = "Several possible company websites matched. Verify the official domain before using it.";
        } else {
          websiteLookup.message = "No matching official company website was found.";
        }
      }
      result.websiteLookup = websiteLookup;
    } catch (error) {
      console.warn("[Opportunities] Official website search polling failed", error.message);
      result.websiteLookup = actorFailed
        ? { status: "unavailable", message: error.message || "Could not start the fallback scraper." }
        : { ...websiteLookup, message: "Could not check Apify yet. Retry to check the same search." };
    }
  }

  if (!result.companyWebsite && !result.websiteLookup) {
    result.websiteLookup = {
      status: "needs-review",
      message: companyName
        ? "Add an official company website or retry the company-name search."
        : "A company name or official website is required to search for public business contacts.",
    };
  }

  if (result.companyWebsite &&
    (!result.websiteContactLookup || result.websiteContactLookup.status === "unavailable")) {
    try {
      const contactDetails = await crawlOfficialWebsiteContacts(result.companyWebsite);
      const existing = readOpportunitySource(result);
      const websiteEmail = contactDetails.emails[0];
      const websitePhone = contactDetails.phones[0];
      result.sourceDetails = {
        ...result.sourceDetails,
        ...(!existing.email && websiteEmail && {
          email: websiteEmail.value,
          emailSource: "Official website",
          emailUrl: websiteEmail.sourceUrl,
        }),
        ...(!existing.phone && websitePhone && {
          phone: websitePhone.value,
          phoneSource: "Official website",
          phoneUrl: websitePhone.sourceUrl,
        }),
      };
      result.websiteContactLookup = {
        status: contactDetails.status,
        emailFound: Boolean(existing.email || websiteEmail),
        phoneFound: Boolean(existing.phone || websitePhone),
        pages: contactDetails.pages || [],
        message: contactDetails.status === "found"
          ? "Checked the official website and its contact/about pages for public business details."
          : contactDetails.status === "partial"
            ? "Found some public business details; one or more contact pages could not be read."
          : contactDetails.status === "no-contact"
            ? "The official website was checked, but no public email or phone was found."
            : contactDetails.status === "unavailable"
              ? "The official website opened, but contact pages could not be checked."
              : "The company website needs review before contact details can be used.",
      };
    } catch (error) {
      console.warn("[Opportunities] Official website contact extraction failed", error.message);
      result.websiteContactLookup = {
        status: "unavailable",
        message: error.message || "Could not read the official company website.",
      };
    }
  }

  result.markModified("companyWebsite");
  result.markModified("companyWebsiteSource");
  result.markModified("websiteLookup");
  result.markModified("websiteContactLookup");
  result.markModified("sourceDetails");
  await scan.save();
}

const defaultOpportunityApolloOptions = { role: true, email: true, phone: true, skip: true };

export function missingOpportunityApolloFields(contact, { role, email, phone }) {
  const verifiedEmail = contact?.email && (["verified", "deliverable"].includes(contact.emailStatus) ||
    (!contact.emailStatus && contact.emailSource === "Apollo"));
  return {
    role: role && !(contact?.title && contact?.company),
    email: email && !verifiedEmail,
    phone: phone && !(contact?.phone && (!contact.phoneSource || contact.phoneSource === "Apollo")),
  };
}

export async function findOpportunityContact(userId, runId, resultId, identity) {
  const until = new Date(Date.now() + 5 * 60_000);
  const scan = await OpportunityScan.findOneAndUpdate({ _id: runId, userId, status: { $in: ['completed', 'cancelled'] },
    results: { $elemMatch: { id: resultId, $or: [{ contactLockUntil: null }, { contactLockUntil: { $lt: new Date() } }] } },
  }, { $set: { 'results.$.contactLockUntil': until } }, { returnDocument: 'after' });
  if (!scan) {
    if (!await OpportunityScan.exists({ _id: runId, userId, 'results.id': resultId })) throw ApiError.notFound('Opportunity result not found.');
    throw ApiError.conflict('Wait for discovery to finish or for the current contact lookup to complete.');
  }
  try {
    return await lookupOpportunityContact(scan, scan.results.find(item => item.id === resultId), identity);
  } finally {
    await OpportunityScan.updateOne({ _id: runId, userId }, { $unset: { 'results.$[result].contactLockUntil': '' } },
      { arrayFilters: [{ 'result.id': resultId, 'result.contactLockUntil': until }] });
  }
}

async function lookupOpportunityContact(scan, result, identity) {

  let { mode = "email" } = identity || {};
  let apolloOptions = identity?.apolloOptions ?? defaultOpportunityApolloOptions;
  if (mode === "poll") {
    const resumeMode = result.websiteLookup?.resumeMode;
    apolloOptions = result.websiteLookup?.apolloOptions ?? defaultOpportunityApolloOptions;
    if (result.websiteLookup?.status === "pending" && !result.companyWebsite) {
      await discoverOfficialCompanyContact(scan, result, readOpportunitySource(result).organizationName);
    }
    for (const field of ["email", "mobile"]) {
      if (result.contact?.fullEnrichRequests?.[field]) {
        await lookupFullEnrichField(scan, result, readOpportunitySource(result), result.companyWebsite, field);
      }
    }
    if (result.companyWebsite && resumeMode) {
      mode = resumeMode;
      const { resumeMode: _resumeMode, apolloOptions: _apolloOptions, ...websiteLookup } = result.websiteLookup;
      result.websiteLookup = websiteLookup;
    }
    else {
      result.markModified("contact");
      await scan.save();
      return publicResult(result);
    }
  }
  const lookupIdentity = identity?.identity;
  const reuseApollo = apolloOptions.skip && !lookupIdentity && !identity?.personName;
  const apolloFields = mode === "apollo" && reuseApollo ? missingOpportunityApolloFields(result.contact, apolloOptions) : apolloOptions;
  if (mode === "apollo" && reuseApollo && !apolloFields.role && !apolloFields.email && !apolloFields.phone) {
    result.contact.apolloLookup = { status: "completed", skipped: true };
    result.markModified("contact");
    await scan.save();
    return publicResult(result);
  }
  if (lookupIdentity?.website && !isEmployerWebsite(lookupIdentity.website)) {
    throw new ApiError(400, "Enter the Pakistani employer's website instead of a job board or foreign domain.");
  }
  if (result.companyWebsite && !isEmployerWebsite(result.companyWebsite)) {
    result.companyWebsite = "";
    result.companyWebsiteSource = "";
    result.websiteLookup = null;
    result.websiteContactLookup = null;
    result.sourceDetails = publicResult(result).sourceDetails;
  }
  if (lookupIdentity) result.lookupIdentity = { ...result.lookupIdentity, ...lookupIdentity };
  if (lookupIdentity?.website && lookupIdentity.website !== result.companyWebsite) {
    result.companyWebsite = lookupIdentity.website;
    result.companyWebsiteSource = "User provided";
  }
  if (mode !== "mobile") {
    if (!result.listingContactLookup || result.listingContactLookup.status === "unavailable") {
      try {
        const listing = await crawlListingContacts(result.sourceUrl);
        const source = readOpportunitySource(result);
        const email = listing.emails[0];
        const phone = listing.phones.find(({ value }) =>
          /^(?:\+?92|0)3\d{9}$/.test(value.replace(/[ ().-]/g, ""))) || listing.phones[0];
        result.sourceDetails = {
          ...source,
          ...(!source.email && email && { email: email.value, emailUrl: email.sourceUrl, emailSource: "Public post / application" }),
          ...(!source.phone && phone && { phone: phone.value, phoneUrl: phone.sourceUrl, phoneSource: "Public post / application" }),
        };
        if (!result.organizationName && listing.company) result.organizationName = listing.company;
        if (!result.companyWebsite && listing.website) {
          result.companyWebsite = listing.website;
          result.companyWebsiteSource = "Public job posting";
        }
        result.listingContactLookup = { status: listing.status, applicationUrl: listing.applicationUrl };
      } catch {
        result.listingContactLookup = { status: "unavailable" };
      }
    }
    const companyName = readOpportunitySource(result).organizationName;
    if (companyName && result.organizationName && companyName !== result.organizationName) {
      result.organizationName = companyName;
      if (!result.companyWebsite) result.websiteLookup = null;
    }
    await discoverOfficialCompanyContact(scan, result, companyName);
  }
  const location = result.location === "Not specified"
    ? scan.service.locations.join(", ")
    : result.location;
  const source = readOpportunitySource(result);
  result.sourceDetails = source;
  const lookup = result.lookupIdentity;
  const website = isEmployerWebsite(lookup?.website) ? lookup.website : result.companyWebsite;
  const email = lookup?.email || source.email;
  const profileUrl = lookup?.profileUrl || result.contact?.profileUrl || source.profileUrl;
  result.contact = result.contact || {};
  if (identity?.personName && identity.personName !== (result.contact.name || source.personName)) {
    result.contact.name = identity.personName;
    result.contact.nameSource = "User provided";
  } else if (source.personName && !result.contact.name) {
    result.contact.name = source.personName;
    result.contact.nameSource = "Original listing";
  }
  const name = result.organizationName || source.organizationName || result.contact.name;
  if (["email", "apollo", "guess"].includes(mode) && !website && !email && !profileUrl &&
    result.websiteLookup?.status === "pending") {
    result.websiteLookup = { ...result.websiteLookup, resumeMode: mode,
      ...(mode === "apollo" && { apolloOptions }),
    };
    await scan.save();
    return publicResult(result);
  }
  if (mode === "email" || mode === "apollo") {
    if (!name && !website && !email && !profileUrl) {
      result.contact = {
        ...result.contact,
        status: "needs-review",
        message: "Add a company name, official website, public email, or LinkedIn profile before looking up a contact.",
      };
    } else if (!process.env.APOLLO_API_KEY?.trim()) {
      result.contact = {
        ...result.contact,
        status: "unavailable",
        message: "Apollo is not configured on the server. FullEnrich can still be tried when a person's identity is available.",
      };
    } else {
      const [apolloContact] = await lookupApolloContacts([{
        name,
        website,
        personName: result.contact.name,
        location,
        sourcePhone: "",
        sourceEmail: lookup?.email || (source.emailSource === "Original listing" ? email : ""),
        personProfileUrl: profileUrl,
        profileUrl: result.source === "LinkedIn" ? result.sourceUrl : undefined,
        apollo: lookupIdentity ? undefined : result.contact || undefined,
      }], { ...apolloFields, profile: apolloFields.role || apolloFields.email, skip: mode !== "apollo" && reuseApollo }, fetch, scan.service.locations.join("\n"));
      result.contact = {
        ...result.contact,
        ...Object.fromEntries(Object.entries(apolloContact || {}).filter(([, value]) => value != null && value !== "")),
        emailSource: apolloContact?.email ? apolloContact.emailSource || "Apollo" : result.contact.emailSource,
        emailStatus: apolloContact?.email ? apolloContact.emailStatus || "verified" : result.contact.emailStatus,
        phoneSource: apolloContact?.phone ? apolloContact.phoneSource || "Apollo" : result.contact.phoneSource,
      };
      if (apolloContact?.status === "needs-review") {
        result.contact.message = "Apollo could not identify this company. Try its official website or the contact's email or LinkedIn profile.";
      } else if (apolloContact?.status === "unavailable") {
        result.contact.message = apolloContact.message || "Apollo could not complete the contact lookup.";
      } else {
        delete result.contact.message;
      }
      if (!apolloContact?.errorCode) delete result.contact.errorCode;
    }

    result.contact.apolloLookup = { status: result.contact.status === "unavailable" ? "failed" : "completed" };
    if (mode === "email" && !result.contact.email && !source.email) {
      await lookupFullEnrichField(scan, result, source, website, "email");
    }
  } else if (mode === "fullenrich") {
    if (result.contact.email) {
      result.contact.emailLookup = {
        source: result.contact.emailSource || "Existing contact",
        status: "skipped",
        message: "A work email is already available.",
      };
    } else {
      await lookupFullEnrichField(scan, result, source, website, "email");
    }
    if (!result.contact.mobile) await lookupFullEnrichField(scan, result, source, website, "mobile");
  } else if (mode === "mobile") {
    if (!result.contact.name && !result.contact.profileUrl && process.env.APOLLO_API_KEY?.trim()) {
      const [apolloContact] = await lookupApolloContacts([{
        name,
        website,
        location,
        sourcePhone: "",
        sourceEmail: email,
        personProfileUrl: profileUrl,
      }], { role: true, email: false, phone: false, profile: true, skip: false }, fetch, scan.service.locations.join("\n"));
      result.contact = {
        ...result.contact,
        ...Object.fromEntries(Object.entries(apolloContact || {}).filter(([, value]) => value != null && value !== "")),
      };
    }
    if (!result.contact.mobile) {
      await lookupFullEnrichField(scan, result, source, website, "mobile");
    }
  } else if (mode === "guess") {
    const company = result.organizationName || source.organizationName;
    const linkedinCompany = result.source === "LinkedIn" ? result.sourceUrl : undefined;
    let personName = personNameForGuess(String(result.contact.name || "").trim(), company);
    if (!personName && !result.contact.email && !source.email &&
      (website || profileUrl || linkedinCompany) && process.env.APOLLO_API_KEY?.trim()) {
      const [match] = await lookupApolloContacts([{
        name: company, website, location, personProfileUrl: profileUrl, profileUrl: linkedinCompany,
      }], { role: true, email: true, phone: false, profile: true, skip: false }, fetch, scan.service.locations.join("\n"));
      result.contact.apolloLookup = { status: match?.status === "unavailable" ? "failed" : "completed" };
      personName = personNameForGuess(String(match?.name || "").trim(), company);
      if (personName) {
        result.contact.name = personName;
        result.contact.nameSource = "Apollo";
        if (match.profileUrl) result.contact.profileUrl = match.profileUrl;
      }
      if (match?.email) {
        result.contact.email = match.email;
        result.contact.emailSource = "Apollo";
        result.contact.emailStatus = "verified";
        result.contact.status = "partial";
      }
    }
    if ((result.contact.email && ["verified", "deliverable", "safe"].includes(result.contact.emailStatus)) || source.email) {
      result.contact.emailLookup = {
        source: source.email ? source.emailSource : result.contact.emailSource,
        status: "skipped",
        message: source.email ? "A public email is available from the listing or company website."
          : "A verified work email is available.",
      };
    } else {
      const domain = businessDomain(website);
      if (!personName || !domain) {
        result.contact.emailLookup = {
          source: "OpenLeads",
          status: "needs-review",
          missingIdentity: !personName && !domain ? "name-and-domain" : !personName ? "name" : "domain",
          message: !personName && !domain ? "No person or official company website could be confirmed."
            : !personName ? "No named contact was found for this company."
            : "No official company website could be confirmed for this person.",
        };
      } else {
        let verification;
        try {
          verification = await findOpenLeadsEmail(personName, domain);
        } catch (error) {
          result.contact.emailLookup = { source: "OpenLeads", status: "unavailable", message: error.message };
          result.markModified("contact");
          await scan.save();
          return publicResult(result);
        }
        const candidate = verification.email ? {
          email: verification.email,
          status: verification.tier,
          tier: verification.tier,
          evidence: verification.evidence,
          score: verification.score,
          confidencePct: verification.confidencePct,
          reasons: verification.reasons,
        } : null;
        result.contact.emailCandidates = candidate ? [candidate] : [];
        result.contact.emailLookup = {
          source: `OpenLeads ${verification.version}`,
          status: candidate && verification.tier === "safe"
            ? "verified"
            : candidate ? verification.tier === "bad" ? "rejected" : "needs-review" : "not-found",
          tier: verification.tier,
          evidence: verification.evidence,
          score: verification.score,
          confidencePct: verification.confidencePct,
          reasons: verification.reasons,
          message: candidate && verification.tier === "safe"
            ? "OpenLeads marked this email safe based on its available checks; confirm the evidence before outreach."
            : candidate
              ? "OpenLeads found an email candidate but did not mark it safe. Review its evidence before use."
              : "OpenLeads did not find an email candidate for this person and domain.",
        };
        if (verification.tier === "safe" && candidate) {
          result.contact.email = candidate.email;
          result.contact.emailSource = `OpenLeads ${verification.version}`;
          result.contact.emailStatus = "safe";
          result.contact.status = "partial";
        }
      }
    }
  }

  result.contact.source = source;
  result.markModified("contact");
  await scan.save();
  return publicResult(result);
}

export function personNameForGuess(name, organizationName = "") {
  const normalized = (value) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}]+/gu, " ").trim();
  const words = name.match(/\p{L}[\p{L}\p{M}]*/gu) ?? [];
  return words.length >= 2 && !/\d/.test(name) && normalized(name) !== normalized(organizationName) ? name : "";
}

function fullEnrichPerson(contact, source, result, website) {
  const profileUrl = result.lookupIdentity?.profileUrl || contact.profileUrl || source.profileUrl;
  if (/^https:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[^/?#]+/i.test(profileUrl || "")) {
    return { linkedin_url: profileUrl };
  }
  const parts = String(contact.name || "").trim().split(/\s+/).filter(Boolean);
  const domain = businessDomain(website);
  const companyName = contact.company || result.organizationName || source.organizationName;
  if (parts.length < 2 || (!domain && !companyName)) return null;
  return {
    first_name: parts[0],
    last_name: parts.slice(1).join(" "),
    ...(domain && { domain }),
    ...(!domain && companyName && { company_name: companyName }),
    full_name: contact.name,
  };
}

async function lookupFullEnrichField(scan, result, source, website, field) {
  const contact = result.contact;
  const lookupKey = field === "email" ? "emailLookup" : "mobileLookup";
  const pendingRequests = contact.fullEnrichRequests || {};
  if (!env.contactEnrichment.fullEnrichApiKey) {
    contact[lookupKey] = {
      source: "FullEnrich",
      status: "unavailable",
      message: "FullEnrich is not configured on the server.",
    };
    return;
  }

  let enrichmentId = pendingRequests[field];
  if (enrichmentId === 'starting') {
    contact[lookupKey] = { source: 'FullEnrich', status: 'unavailable', message: 'The previous start was not confirmed. Check FullEnrich usage before requesting another lookup.' };
    return;
  }
  const person = enrichmentId ? null : fullEnrichPerson(contact, source, result, website);
  if (!enrichmentId && !person) {
    contact[lookupKey] = {
      source: "FullEnrich",
      status: "needs-review",
      message: "FullEnrich needs a LinkedIn person profile or a person's first and last name plus their company.",
    };
    return;
  }

  try {
    if (!enrichmentId) {
      contact.fullEnrichRequests = { ...pendingRequests, [field]: 'starting' };
      contact[lookupKey] = { source: 'FullEnrich', status: 'pending', message: 'Starting FullEnrich lookup…' };
      result.markModified('contact');
      await scan.save();
      enrichmentId = await startFullEnrich(person, field);
      contact.fullEnrichRequests = { ...pendingRequests, [field]: enrichmentId };
      contact[lookupKey] = { source: "FullEnrich", status: "pending" };
      result.markModified("contact");
      await scan.save();
    }
    const lookup = await getFullEnrichResult(enrichmentId);
    if (lookup.status === "pending") {
      contact[lookupKey] = {
        source: "FullEnrich",
        status: "pending",
        message: "FullEnrich is still processing. Check again in a little while; this will reuse the same request.",
      };
      return;
    }

    const remainingRequests = { ...(contact.fullEnrichRequests || {}) };
    delete remainingRequests[field];
    if (Object.keys(remainingRequests).length) contact.fullEnrichRequests = remainingRequests;
    else delete contact.fullEnrichRequests;

    const record = lookup.record;
    const info = record?.contact_info || {};
    if (field === "email") {
      const emails = [
        info.most_probable_work_email,
        ...(Array.isArray(info.work_emails) ? info.work_emails : []),
      ].filter((candidate) => candidate?.email && ["DELIVERABLE", "HIGH_PROBABILITY", "CATCH_ALL"].includes(candidate.status));
      const email = emails.find((candidate) => candidate.status === "DELIVERABLE") ||
        emails.find((candidate) => candidate.status === "HIGH_PROBABILITY") || emails[0];
      if (email) {
        contact.email = email.email;
        contact.emailSource = "FullEnrich";
        contact.emailStatus = email.status.toLowerCase().replace(/_/g, "-");
      }
      contact[lookupKey] = {
        source: "FullEnrich",
        status: email ? "found" : "not-found",
        emailStatus: email?.status?.toLowerCase().replace(/_/g, "-"),
        credits: lookup.credits,
      };
    } else {
      const phone = info.most_probable_phone;
      if (phone?.number) {
        contact.mobile = phone.number;
        contact.mobileSource = "FullEnrich";
        contact.mobileStatus = phone.line_status?.toLowerCase().replace(/_/g, "-") || "returned";
      }
      contact[lookupKey] = {
        source: "FullEnrich",
        status: phone?.number ? "found" : "not-found",
        credits: lookup.credits,
      };
    }
    if (record?.profile?.full_name && !contact.name) contact.name = record.profile.full_name;
    if (contact.email || contact.mobile || contact.phone) contact.status = "partial";
  } catch (error) {
    if (contact.fullEnrichRequests?.[field] === 'starting' && error.statusCode === 502) {
      contact[lookupKey] = { source: 'FullEnrich', status: 'unavailable', message: 'The start was not confirmed. Check FullEnrich usage before retrying.' };
      result.markModified('contact');
      await scan.save();
      return;
    }
    const retry = contact.fullEnrichRequests?.[field] && contact.fullEnrichRequests[field] !== 'starting' && [429, 502, 503].includes(error.statusCode);
    if (!retry && contact.fullEnrichRequests) delete contact.fullEnrichRequests[field];
    contact[lookupKey] = {
      source: "FullEnrich",
      status: retry ? "pending" : "unavailable",
      message: error.message,
    };
    result.markModified("contact");
    await scan.save();
  }
}

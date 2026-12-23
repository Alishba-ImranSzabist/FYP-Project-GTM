import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { recommendationApiService } from "../../AIRecommendations/Services/recommendationApi.service";
import { dataEnrichmentService } from "../Services/dataEnrichment.service";
import { recommendationPrefill } from "../recommendationPrefill";
import { PAKISTAN_CITIES } from "../../Campaigns/pakistanCities";
import { pakistanCitySet, validAudienceDescription, validPakistanLocation, validSearchTerm } from "../collectionValidation";

const isActive = (job) => ["starting", "running"].includes(job?.status);
const supportedSources = new Set(["maps", "linkedin", "instagram", "web"]);
const pakistanCities = pakistanCitySet(Object.keys(PAKISTAN_CITIES));

const defaultApolloOptions = { role: true, email: true, phone: false, mobile: false, skip: true };

function readApolloOptions(settingsKey) {
  try {
    return { ...defaultApolloOptions, ...JSON.parse(window.localStorage.getItem(settingsKey)) };
  } catch {
    return defaultApolloOptions;
  }
}

function readReviewSettings(key) {
  try { return JSON.parse(localStorage.getItem(`${key}:review`)) || {}; } catch { return {}; }
}

export default function useDataEnrichment(apolloSettingsKey, restoredSetup) {
  const [searchParams, setSearchParams] = useSearchParams();
  const recommendationId = searchParams.get("recommendationId");
  const requestedView = searchParams.get("view");
  const requestedStep = { progress: 1, leads: 2 }[requestedView] ?? 0;
  const [step, setStep] = useState(requestedStep);
  const [campaigns, setCampaigns] = useState([]);
  const [campaignId, setCampaignId] = useState("");
  const [keywordText, setKeywordText] = useState("");
  const [audienceDescription, setAudienceDescription] = useState("");
  const [pausedProgress, setPausedProgress] = useState(null);
  const [cancelling, setCancelling] = useState(false);
  const [location, setLocation] = useState("");
  const [requestedSources, setSources] = useState(["maps"]);
  const [sourceFilter, setSourceFilter] = useState("");
  const [maxRecords, setMaxRecords] = useState("10");
  const [loading, setLoading] = useState(true);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [criteriaSource, setCriteriaSource] = useState("");
  const [starting, setStarting] = useState(false);
  const [apolloOptions, setApolloOptionsState] = useState(() => readApolloOptions(apolloSettingsKey));
  useEffect(() => {
    setApolloOptionsState(readApolloOptions(apolloSettingsKey));
  }, [apolloSettingsKey]);

  function setApolloOptions(options) {
    const nextOptions = { ...defaultApolloOptions, ...options };
    setApolloOptionsState(nextOptions);
    try {
      window.localStorage.setItem(apolloSettingsKey, JSON.stringify(nextOptions));
    } catch {
      // Keep settings available for this visit if browser storage is blocked.
    }
  }
  const [enriching, setEnriching] = useState(false);
  const [providerStatusFailed, setProviderStatusFailed] = useState(false);
  const [providers, setProviders] = useState(null);
  useEffect(() => {
    let active = true;
    dataEnrichmentService.sources().then((configuration) => {
      if (active) setProviders(configuration);
    }).catch(() => {
      if (active) setProviderStatusFailed(true);
    });
    return () => { active = false; };
  }, []);
  const [saving, setSaving] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [job, setJob] = useState(null);
  const [leads, setLeads] = useState([]);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState([]);
  const [notice, setNotice] = useState("");
  const [activeLead, setActiveLead] = useState(null);
  const startingRef = useRef(false);

  const scraping = starting || retrying || isActive(job);
  const collecting = scraping || enriching;
  const stopping = cancelling || Boolean(job?.cancelling);
  const progressPaused = Boolean(pausedProgress && isActive(job) && !stopping);
  const sources = requestedSources.filter((id) =>
    supportedSources.has(id) && providers?.sources?.[id]?.preferences?.enabled !== false);
  const jobId = job?.id;
  const jobStatus = job?.status;
  const recoveryAt = job?.recoveryAt;
  const limit = Number(maxRecords);
  const keywords = [...new Map(keywordText.split(/[\n,]/)
    .map((term) => term.trim()).filter(Boolean)
    .map((term) => [term.toLowerCase(), term])).values()];
  const keywordError = !keywords.length ? "Enter at least one search term." :
    keywords.length > 20 ? "Enter up to 20 search terms." : keywords.length > limit && limit > 0
    ? "Set the record limit at or above the number of search terms."
    : keywords.some((term) => term.length < 2 || term.length > 100)
      ? "Each search term must be 2–100 characters."
      : keywords.some((term) => !validSearchTerm(term)) ? "Enter meaningful search terms and remove stray symbols." : "";
  const locations = location.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const locationError = !locations.length ? "Enter at least one location in Pakistan." :
    locations.length > 5 || locations.some((line) => line.length > 120 || !validPakistanLocation(line, pakistanCities))
    ? "Enter up to five Pakistani locations, one per line. Use a city or an area and city, such as Gulberg, Lahore." : "";
  const audience = audienceDescription.trim();
  const audienceError = !audience ? "Enter an audience or opportunity description."
    : validAudienceDescription(audience) ? "" : "Describe the audience using words and remove stray symbols.";
  const limitError = !Number.isInteger(limit) || limit < 1 || limit > 1000 ? "Enter a whole number from 1 to 1,000."
    : limit < sources.length ? "Allow at least one record per selected source." : "";
  const canStart = !loading && !loadFailed && !collecting && providers?.apifyConfigured !== false && campaigns.some(({ id }) => id === campaignId) &&
    sources.length > 0 && !keywordError && !limitError && !locationError && !audienceError;

  function applyRecommendation(campaign, recommendation) {
    const prefill = recommendation ? recommendationPrefill(recommendation, campaign) : null;
    setCampaignId(campaign?.id ?? "");
    setAudienceDescription(prefill?.audienceDescription ?? "");
    setKeywordText(prefill?.keywordText ?? "");
    setLocation(prefill?.location ?? "");
    setMaxRecords(prefill?.maxRecords ?? "10");
    setCriteriaSource(prefill ? "Approved AI recommendation" : "");
    setNotice(prefill?.notice ?? "");
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadFailed(false);
    async function load() {
      const [campaignResult, runResult, recommendationResult] = await Promise.allSettled([
        recommendationApiService.collectionCampaigns(),
        dataEnrichmentService.latestRun(),
        recommendationId ? recommendationApiService.get(recommendationId) : null,
      ]);
      if (!active) return;
      const availableCampaigns = campaignResult.status === "fulfilled" && Array.isArray(campaignResult.value?.campaigns) ? campaignResult.value.campaigns : [];
      setCampaigns(availableCampaigns);
      if (runResult.status === "fulfilled" && runResult.value.job) {
        const { job: latest, leads: records } = runResult.value;
        setSources((latest.sources ?? [latest.source ?? "maps"]).filter((source) => supportedSources.has(source)));
        setJob(latest);
        setLeads(records);
        const review = readReviewSettings(apolloSettingsKey);
        if (review.jobId === latest.id) {
          setQuery(typeof review.query === 'string' ? review.query : '');
          setSourceFilter(supportedSources.has(review.sourceFilter) ? review.sourceFilter : '');
          setSelected(Array.isArray(review.selected) ? review.selected.filter(id => records.some(row => row.id === id)) : []);
        }
        if (isActive(latest)) {
          setCampaignId(latest.campaignId);
          setKeywordText((latest.keywords ?? [latest.keyword].filter(Boolean)).join("\n"));
          setLocation(latest.location);
          setMaxRecords(String(latest.maxRecords));
          setAudienceDescription(latest.audienceDescription || "");
        }
        if (!requestedView) {
          setStep(["completed", "cancelled"].includes(latest.status) ? 2 : isActive(latest) ? 1 : 0);
        }
        if (latest.errorMessage) setNotice(latest.errorMessage);
      }
      if (restoredSetup && typeof restoredSetup.keywordText === 'string' && typeof restoredSetup.location === 'string' &&
          typeof restoredSetup.audienceDescription === 'string' && Array.isArray(restoredSetup.sources) &&
          (!restoredSetup.campaignId || availableCampaigns.some(({ id }) => id === restoredSetup.campaignId))) {
        setCampaignId(restoredSetup.campaignId);
        setKeywordText(restoredSetup.keywordText);
        setLocation(restoredSetup.location);
        setMaxRecords(restoredSetup.maxRecords);
        setAudienceDescription(restoredSetup.audienceDescription);
        setSources(restoredSetup.sources);
        setCriteriaSource(restoredSetup.criteriaSource);
        setStep(0);
      } else if (recommendationId && runResult.status === "fulfilled") {
        const recommendation = recommendationResult.value?.recommendation;
        const campaign = availableCampaigns.find(({ id }) => id === recommendation?.campaignId);
        if (isActive(runResult.value.job)) {
          setNotice("A collection is already running. Let it finish, then reopen the AI recommendation to use it.");
        } else if (campaign && recommendation.reviewStatus === "approved" && recommendation.savedInHistory) {
          applyRecommendation(campaign, recommendation);
          setStep(0);
        } else {
          setNotice("Choose a campaign with an approved AI recommendation saved in history.");
        }
      }
      const failure = [campaignResult, runResult].find(({ status }) => status === "rejected");
      if (failure || (campaignResult.status === 'fulfilled' && !Array.isArray(campaignResult.value?.campaigns))) {
        setLoadFailed(true);
        setNotice(failure?.reason?.message || 'Could not load your collection workspace. Please retry.');
      }
      setLoading(false);
    }
    load();
    return () => {
      active = false;
    };
  }, [recommendationId, restoredSetup, apolloSettingsKey, loadAttempt]);

  useEffect(() => {
    if (loading || !jobId) return;
    try { localStorage.setItem(`${apolloSettingsKey}:review`, JSON.stringify({ jobId, query, sourceFilter, selected })); } catch { /* Current visit still works. */ }
  }, [apolloSettingsKey, jobId, loading, query, sourceFilter, selected]);

  useEffect(() => {
    if (!isActive(job)) setPausedProgress(null);
  }, [jobStatus]);

  useEffect(() => {
    if (cancelling || !jobId || (!isActive({ status: jobStatus }) && !recoveryAt)) return;
    let cancelled = false;
    let timer;
    async function poll() {
      try {
        const { job: nextJob, leads: records } = await dataEnrichmentService.getRun(jobId);
        if (cancelled) return;
        setJob(nextJob);
        setLeads(records);
        if (nextJob.recoveryAt) {
          setNotice("A source will retry after its cooldown. Available results can still be reviewed.");
          timer = window.setTimeout(poll, Math.max(2_000, Date.parse(nextJob.recoveryAt) - Date.now()));
        } else if (["completed", "cancelled"].includes(nextJob.status)) {
          setNotice(nextJob.errorMessage || "");
        } else if (nextJob.status === "failed") {
          setNotice(nextJob.errorMessage);
        } else {
          setNotice(nextJob.errorMessage || "");
          timer = window.setTimeout(poll, 2000);
        }
      } catch (error) {
        if (cancelled) return;
        setNotice(error.message || "Could not check the run. Retrying shortly.");
        timer = window.setTimeout(poll, 8000);
      }
    }
    timer = window.setTimeout(poll, recoveryAt ? Math.max(1_500, Date.parse(recoveryAt) - Date.now()) : 1500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [jobId, jobStatus, recoveryAt, cancelling]);

  function selectCampaign(id) {
    const campaign = campaigns.find((item) => item.id === id);
    applyRecommendation(campaign, campaign?.recommendation);
    return Boolean(campaign?.recommendation);
  }

  async function startCollection() {
    if (!canStart || startingRef.current) return;
    startingRef.current = true;
    setStarting(true);
    setNotice("");
    setActiveLead(null);
    setPausedProgress(null);
    setStep(1);
    try {
      const result = await dataEnrichmentService.startRun({
        campaignId, keywords, audienceDescription, location: location.trim(), maxRecords: limit, sources,
      });
      setJob(result.job);
      setLeads([]);
      setSelected([]);
      setQuery("");
      setSourceFilter("");
      if (recommendationId) {
        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete("recommendationId");
        setSearchParams(nextParams, { replace: true });
      }
    } catch (error) {
      // The request may have reached the server even when its response was lost.
      try {
        const recovered = await dataEnrichmentService.latestRun();
        if (recovered.job && (isActive(recovered.job) || (recovered.job.id !== job?.id && recovered.job.campaignId === campaignId))) {
          setJob(recovered.job);
          setLeads(recovered.leads);
          setCampaignId(recovered.job.campaignId);
          setStep(1);
          setNotice('Collection recovered from the server.');
          return;
        }
      } catch { /* Report the original failure; do not start another paid request. */ }
      setStep(0);
      setNotice(error.message || "Could not start collection.");
    } finally {
      startingRef.current = false;
      setStarting(false);
    }
  }

  const filteredLeads = useMemo(() => {
    const term = query.trim().toLowerCase();
    return leads.filter((lead) => (!sourceFilter || lead.sourceId === sourceFilter) &&
      `${lead.name} ${lead.location} ${lead.apollo?.name ?? ""} ${lead.apollo?.company ?? ""} ${lead.apollo?.email ?? ""}`.toLowerCase().includes(term));
  }, [leads, query, sourceFilter]);
  const exportableLeads = selected.length
    ? leads.filter((lead) => selected.includes(lead.id))
    : filteredLeads;

  const toggleLead = (id) =>
    setSelected((items) => items.includes(id) ? items.filter((item) => item !== id) : [...items, id]);

  async function enrichResults() {
    if (collecting || saving || enriching || !["completed", "cancelled"].includes(job?.status) || !providers?.apolloConfigured) return;
    const eligible = leads.filter((lead) => selected.includes(lead.id));
    if (!eligible.length) {
      setNotice("Select collected leads to request Apollo enrichment.");
      return;
    }
    setEnriching(true);
    try {
      for (let offset = 0; offset < eligible.length; offset += 5) {
        const batchIds = eligible.slice(offset, offset + 5).map(({ id }) => id);
        setNotice(`Looking up leads ${offset + 1}–${offset + batchIds.length} of ${eligible.length}.`);
        const { mobile, ...options } = apolloOptions;
        const result = await dataEnrichmentService.enrich(job.id, batchIds, { ...options, ...(mobile && { mobile }) });
        setLeads(result.leads);
        setActiveLead((lead) => result.leads.find((item) => item.id === lead?.id) ?? null);
        const exhausted = result.leads.find(lead => batchIds.includes(lead.id) && lead.apollo?.errorCode === "BILLING.LIMIT.CREDITS_EXHAUSTED");
        if (exhausted) {
          setNotice(exhausted.apollo.message);
          return;
        }
      }
      setNotice("Apollo lookup finished. Review each contact status.");
    } catch (error) {
      setNotice(error.message || "Apollo lookup could not finish.");
    } finally {
      setEnriching(false);
    }
  }

  async function saveResults() {
    if (collecting || saving || !["completed", "cancelled", "failed"].includes(job?.status) || !job.reviewRequired) return;
    const ids = selected.filter((id) => leads.some((lead) => lead.id === id));
    if (!ids.length) return;
    setSaving(true);
    try {
      const result = await dataEnrichmentService.saveLeads(job.id, ids);
      setLeads(result.leads);
      setSelected([]);
      setNotice("Results saved to Leads.");
    } catch (error) {
      setNotice(error.message || "Could not save the selected results.");
    } finally {
      setSaving(false);
    }
  }

  const pendingLookups = JSON.stringify(leads.flatMap(({ apollo, id }) => [
    ...(apollo?.emailLookup?.status === "pending" ? [[id, "poll"]] : []),
    ...(apollo?.apolloMobileLookup?.status === "pending" ? [[id, "poll-apollo"]] : []),
  ]));
  useEffect(() => {
    if (!job?.id || pendingLookups === "[]" || enriching || saving) return;
    let cancelled = false;
    let timer;
    async function pollLookups() {
      for (const [id, mode] of JSON.parse(pendingLookups)) {
        if (cancelled) return;
        try {
          const result = await dataEnrichmentService.emailLookup(job.id, id, mode);
          if (cancelled) return;
          setLeads(result.leads);
          setActiveLead((lead) => result.leads.find((item) => item.id === lead?.id) ?? null);
        } catch (error) {
          if (!cancelled) setNotice(error.message || "Could not check pending contact lookups.");
        }
      }
      if (!cancelled) timer = window.setTimeout(pollLookups, 8000);
    }
    timer = window.setTimeout(pollLookups, 3000);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [job?.id, pendingLookups, enriching, saving]);

  async function lookupEmail(mode) {
    if (collecting || saving || enriching || !job?.reviewRequired || !["completed", "cancelled"].includes(job.status)) return;
    const ids = leads.filter(({ id, apollo }) => selected.includes(id) && (mode !== "fullenrich-email" || !apollo?.email))
      .map(({ id }) => id);
    if (!ids.length) return;
    const provider = mode === "guess" ? "OpenLeads" : "FullEnrich";
    setEnriching(true);
    try {
      for (const [index, id] of ids.entries()) {
        setNotice(`${provider} · ${index + 1} of ${ids.length}`);
        const result = await dataEnrichmentService.emailLookup(job.id, id, mode);
        setLeads(result.leads);
        setActiveLead((lead) => result.leads.find((item) => item.id === lead?.id) ?? null);
      }
      setNotice(`${provider} requests checked. Pending results will update automatically.`);
    } catch (error) {
      setNotice(error.message || `${provider} lookup could not finish.`);
    } finally {
      setEnriching(false);
    }
  }

  async function retrySource(source) {
    if (collecting || saving || !job) return;
    setRetrying(true);
    setNotice("");
    try {
      const { job: nextJob } = await dataEnrichmentService.retrySource(job.id, source);
      setJob(nextJob);
      if (isActive(nextJob)) setStep(1);
      else setNotice(nextJob.errorMessage || "The retry did not start.");
    } catch (error) {
      setNotice(error.message || "Could not retry the search.");
    } finally {
      setRetrying(false);
    }
  }

  const toggleSource = (id) =>
    setSources((items) => items.includes(id) ? items.filter((item) => item !== id) : [...items, id]);

  async function cancelRun() {
    if (!isActive(job) || stopping) return;
    setCancelling(true);
    setPausedProgress(null);
    try {
      const result = await dataEnrichmentService.cancelRun(job.id);
      setJob(result.job);
      setLeads(result.leads);
      setNotice(result.job.cancelling ? "Stopping the remaining searches. Finished results will stay available."
        : result.job.status === "cancelled" ? "Collection cancelled. Finished results are available for review." : "Collection finished.");
    } catch (error) {
      setNotice(error.message || "Could not cancel the collection.");
    } finally {
      setCancelling(false);
    }
  }

  function filterBySource(id) {
    setSourceFilter(id);
    setSelected([]);
  }

  return {
    audienceDescription, setAudienceDescription, progressPaused, scraping, stopping, cancelRun,
    progressSnapshot: progressPaused ? pausedProgress : { job, leads },
    toggleProgressUpdates: () => setPausedProgress(progressPaused ? null : { job, leads }),
    step, setStep, campaigns, campaignId, selectCampaign, keywordText, setKeywordText, keywords, keywordError, starting,
    loadFailed, retryLoad: () => setLoadAttempt(attempt => attempt + 1),
    location, setLocation, sources, setSources, toggleSource, sourceFilter, filterBySource, maxRecords, setMaxRecords, limitError, locationError, audienceError, loading, criteriaSource, collecting, canStart,
    job, query, setQuery, selected, setSelected, notice, setNotice, activeLead, setActiveLead,
    leads, filteredLeads, toggleLead, startCollection, providers, providerStatusFailed, apolloOptions, setApolloOptions, enriching, enrichResults, lookupEmail, saving, saveResults, retrying, retrySource,
    canExport: exportableLeads.length > 0,
    handleExport: () => dataEnrichmentService.exportLeadsCsv(exportableLeads),
  };
}

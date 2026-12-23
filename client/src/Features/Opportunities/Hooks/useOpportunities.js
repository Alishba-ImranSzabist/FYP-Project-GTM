import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { serviceListingService } from "../../ServiceListings/Services/serviceListing.service";
import { opportunitiesService } from "../Services/opportunities.service";
import { isApolloWaiting, savedApolloProgress } from "../apolloProgress";

const isRunning = (run) => ["starting", "running"].includes(run?.status);
const canReview = (run) => ["completed", "cancelled"].includes(run?.status);
const hasPendingContact = (item) => [
  item.websiteLookup, item.contact?.emailLookup, item.contact?.mobileLookup,
].some((lookup) => lookup?.status === "pending");
const defaultApolloOptions = { role: true, email: true, phone: true, skip: true };

function readApolloOptions(key) {
  try {
    const saved = JSON.parse(window.localStorage.getItem(key));
    return Object.fromEntries(Object.entries(defaultApolloOptions).map(([option, fallback]) => [
      option, typeof saved?.[option] === "boolean" ? saved[option] : fallback,
    ]));
  } catch {
    return defaultApolloOptions;
  }
}

function readSavedView(key) {
  try {
    const saved = JSON.parse(window.localStorage.getItem(`${key}:view`));
    return saved && typeof saved === "object" ? saved : {};
  } catch {
    return {};
  }
}

async function listActiveServices() {
  const firstPage = await serviceListingService.list({ page: 1, limit: 50 });
  const services = [...firstPage.services];
  for (let page = 2; page <= firstPage.pages; page += 1) {
    const result = await serviceListingService.list({ page, limit: 50 });
    services.push(...result.services);
  }
  return services.filter((service) => service.status === "active");
}

export default function useOpportunities(apolloSettingsKey) {
  const [searchParams, setSearchParams] = useSearchParams();
  const validStages = ["history", "setup", "scanning", "results"];
  const requestedStage = searchParams.get("stage");
  const [savedView] = useState(() => readSavedView(apolloSettingsKey));
  const [stage, setStage] = useState(() => validStages.includes(requestedStage) ? requestedStage : validStages.includes(savedView.stage) ? savedView.stage : "history");
  const [services, setServices] = useState([]);
  const [serviceId, setServiceId] = useState(() => searchParams.get("serviceId") || savedView.serviceId || "");
  const [maxRecords, setMaxRecords] = useState(() => typeof savedView.maxRecords === 'string' ? savedView.maxRecords : '50');
  const [config, setConfig] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadingRun, setLoadingRun] = useState(false);
  const [starting, setStarting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [bulkLookup, setBulkLookup] = useState(null);
  const [apolloRun, setApolloRun] = useState(null);
  const [apolloOptions, setApolloOptions] = useState(() => readApolloOptions(apolloSettingsKey));
  const hasApolloFields = apolloOptions.role || apolloOptions.email || apolloOptions.phone;
  useEffect(() => { setApolloOptions(readApolloOptions(apolloSettingsKey)); }, [apolloSettingsKey]);
  useEffect(() => {
    const saved = readSavedView(apolloSettingsKey);
    if (!searchParams.has("stage") && validStages.includes(saved.stage)) setStage(saved.stage);
    if (!searchParams.has("serviceId")) setServiceId(saved.serviceId || "");
  }, [apolloSettingsKey]);

  function setApolloOption(option, enabled) {
    const next = { ...apolloOptions, [option]: enabled };
    setApolloOptions(next);
    try {
      window.localStorage.setItem(apolloSettingsKey, JSON.stringify(next));
    } catch {
      // Settings still apply for this visit when browser storage is blocked.
    }
  }
  const [run, setRun] = useState(null);
  const [pausedProgress, setPausedProgress] = useState(null);
  const [cancelling, setCancelling] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState("");
  const latestRequest = useRef(0);
  const startingRef = useRef(false);

  useEffect(() => {
    const next = new URLSearchParams(searchParams);
    next.set("stage", stage);
    if (serviceId) next.set("serviceId", serviceId);
    else next.delete("serviceId");
    if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace: true });
  }, [stage, serviceId, searchParams, setSearchParams]);
  useEffect(() => {
    try {
      window.localStorage.setItem(`${apolloSettingsKey}:view`, JSON.stringify({ stage, serviceId, maxRecords }));
    } catch {
      // URL state remains available for this visit if browser storage is blocked.
    }
  }, [apolloSettingsKey, stage, serviceId, maxRecords]);
  const pendingContactIds = (run?.results || []).filter(hasPendingContact).map(({ id }) => id).join(",");
  const currentApolloRun = apolloRun?.runId === run?.id ? apolloRun : null;
  const waitingForApollo = currentApolloRun ? run.results.filter((item) =>
    currentApolloRun.ids.slice(0, currentApolloRun.processed).includes(item.id) && isApolloWaiting(item)).length : 0;
  const apolloProgress = currentApolloRun ? {
    ...currentApolloRun,
    total: currentApolloRun.ids.length,
    completed: Math.max(0, currentApolloRun.processed - waitingForApollo),
  } : savedApolloProgress(run?.results);
  const stopping = cancelling || Boolean(run?.cancelling && isRunning(run));
  const progressPaused = Boolean(pausedProgress?.run?.id === run?.id && pausedProgress && isRunning(run) && !stopping);

  useEffect(() => {
    setPausedProgress((snapshot) => snapshot?.run?.id !== run?.id || !isRunning(run) || stopping ? null : snapshot);
  }, [run?.id, run?.status, stopping]);

  useEffect(() => {
    const runId = run?.id;
    if (!runId || !pendingContactIds || bulkLookup || saving) return;
    let stopped = false;
    let timer;
    async function checkPendingContacts() {
      for (const id of pendingContactIds.split(",")) {
        if (stopped) return;
        try {
          const updated = await opportunitiesService.findContact(runId, id, "", "poll");
          if (stopped) return;
          setRun((current) => current?.id === runId ? {
            ...current,
            results: current.results.map((item) => item.id === id ? updated : item),
          } : current);
        } catch {
          // A temporary error can be retried against the existing provider request.
        }
      }
      if (!stopped) timer = window.setTimeout(checkPendingContacts, 8000);
    }
    timer = window.setTimeout(checkPendingContacts, 3000);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [run?.id, pendingContactIds, bulkLookup, saving]);

  useEffect(() => {
    let activeRequest = true;
    setLoading(true);
    setLoadFailed(false);
    async function loadWorkspace() {
      try {
        const [availableServices, scraperConfig] = await Promise.all([
          listActiveServices(),
          opportunitiesService.config(),
        ]);
        if (!activeRequest) return;
        setServices(availableServices);
        setConfig(scraperConfig);
        setServiceId((current) => current || availableServices[0]?.id || "");
      } catch (error) {
        if (activeRequest) { setLoadFailed(true); setNotice(error.message || "Could not load Opportunity Discovery."); }
      } finally {
        if (activeRequest) setLoading(false);
      }
    }
    loadWorkspace();
    return () => { activeRequest = false; };
  }, [loadAttempt]);

  useEffect(() => {
    if (loading || loadFailed || !serviceId) return undefined;
    let activeRequest = true;
    const requestId = ++latestRequest.current;
    setLoadingRun(true);
    setNotice("");
    setSelectedIds([]);
    opportunitiesService.latest(serviceId).then((latestRun) => {
      if (!activeRequest || requestId !== latestRequest.current) return;
      setRun(latestRun);
      if (latestRun?.id) {
        try {
          const review = JSON.parse(localStorage.getItem(`${apolloSettingsKey}:review`));
          if (review?.runId === latestRun.id) {
            setSearch(typeof review.search === 'string' ? review.search : '');
            setSelectedIds(Array.isArray(review.selectedIds) ? review.selectedIds.filter(id => latestRun.results.some(item => item.id === id)) : []);
          }
        } catch { /* Current visit remains usable. */ }
        if (isRunning(latestRun) && Number.isInteger(latestRun.maxRecords)) setMaxRecords(String(latestRun.maxRecords));
      }
      if (latestRun?.errorMessage) setNotice(latestRun.errorMessage);
    }).catch((error) => {
      if (activeRequest && requestId === latestRequest.current) {
        setRun(null);
        setLoadingRun(false);
        setLoadFailed(true);
        setNotice(error.message || "Could not load the latest opportunity scan.");
      }
    }).finally(() => {
      if (activeRequest && requestId === latestRequest.current) setLoadingRun(false);
    });
    return () => { activeRequest = false; };
  }, [loading, loadFailed, serviceId, apolloSettingsKey]);

  useEffect(() => {
    if (loading || loadingRun || !run?.id) return;
    try { localStorage.setItem(`${apolloSettingsKey}:review`, JSON.stringify({ runId: run.id, search, selectedIds })); } catch { /* Current visit remains usable. */ }
  }, [apolloSettingsKey, loading, loadingRun, run?.id, search, selectedIds]);

  useEffect(() => {
    if (!isRunning(run) || cancelling) return undefined;
    let activeRequest = true;
    let timer;
    async function pollRun() {
      try {
        const latestRun = await opportunitiesService.getRun(run.id);
        if (!activeRequest) return;
        setRun(latestRun);
        if (latestRun.status === "failed") {
          setNotice(latestRun.errorMessage || "The opportunity scan failed.");
        } else if (isRunning(latestRun)) {
          if (latestRun.cancelling) setNotice(latestRun.errorMessage || "Stopping the remaining searches.");
          timer = window.setTimeout(pollRun, latestRun.cancelling && latestRun.errorMessage ? 8000 : 2000);
        } else if (latestRun.status === "cancelled") {
          setNotice(latestRun.errorMessage || "Scan cancelled. Collected opportunities are available for review.");
        } else {
          setNotice(latestRun.errorMessage || "");
        }
      } catch (error) {
        if (!activeRequest) return;
        setNotice(error.message || "Could not check scan progress. Retrying shortly.");
        timer = window.setTimeout(pollRun, 8000);
      }
    }
    timer = window.setTimeout(pollRun, 1200);
    return () => {
      activeRequest = false;
      window.clearTimeout(timer);
    };
  }, [run?.id, run?.status, cancelling]);

  const service = services.find((item) => item.id === serviceId) || null;
  const results = run?.results || [];
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return results.filter((item) => {
      const searchable = [
        item.name, item.handle, item.organizationName, item.location,
        item.quote, item.companyWebsite, item.sourceDetails?.email,
        item.sourceDetails?.phone, item.contact?.email, item.contact?.phone, item.contact?.mobile,
        item.contact?.emailCandidates?.map(({ email }) => email).join(" "),
      ].filter(Boolean).join(" ").toLowerCase();
      return !query || searchable.includes(query);
    });
  }, [results, search]);

  const sourceCount = new Set((config?.actors || []).filter(({ preferences }) => preferences.enabled).map(({ source }) => source)).size;
  const recordLimitError = !Number.isInteger(Number(maxRecords)) || Number(maxRecords) < 1 || Number(maxRecords) > (config?.maxResults || 1000)
    ? `Enter a whole number from 1 to ${config?.maxResults || 1000}.`
    : Number(maxRecords) < sourceCount ? 'Allow at least one record per enabled discovery source.' : '';
  const canStart = Boolean(service && config?.apifyConfigured && !loading && !loadFailed && !loadingRun &&
    config.actors?.some(({ preferences }) => preferences.enabled) &&
    !starting && !stopping && !isRunning(run) && !recordLimitError);

  const startScan = useCallback(async () => {
    if (!canStart || startingRef.current) return;
    startingRef.current = true;
    setStarting(true);
    setNotice("");
    setSelectedIds([]);
    try {
      const nextRun = await opportunitiesService.start(serviceId, Number(maxRecords));
      setRun(nextRun);
      setStage('scanning');
      if (nextRun.errorMessage) setNotice(nextRun.errorMessage);
    } catch (error) {
      try {
        const recovered = await opportunitiesService.latest();
        if (recovered && (isRunning(recovered) || (recovered.id !== run?.id && recovered.serviceId === serviceId))) {
          setServiceId(recovered.serviceId);
          setRun(recovered);
          setStage('scanning');
          setNotice('Opportunity scan recovered from the server.');
          return;
        }
      } catch { /* Report original failure; do not start another scan automatically. */ }
      setNotice(error.message || "Could not start the opportunity scan.");
    } finally {
      startingRef.current = false;
      setStarting(false);
    }
  }, [canStart, serviceId, maxRecords, run?.id]);

  async function cancelRun() {
    if (!isRunning(run) || stopping || starting || loadingRun) return;
    const runId = run.id;
    const requestId = latestRequest.current;
    setCancelling(true);
    setPausedProgress(null);
    setNotice("Stopping the remaining searches...");
    try {
      const next = await opportunitiesService.cancelRun(runId);
      if (requestId !== latestRequest.current) return;
      setRun((current) => current?.id === runId ? next : current);
      setNotice(next.errorMessage || (next.cancelling ? "Stopping the remaining searches. Collected results will stay available."
        : next.status === "cancelled" ? "Scan cancelled. Collected opportunities are available for review."
        : "Scan finished."));
    } catch (error) {
      if (requestId === latestRequest.current) setNotice(error.message || "Could not cancel the scan. Please try again.");
    } finally {
      setCancelling(false);
    }
  }

  function toggleProgressUpdates() {
    if (!isRunning(run) || stopping || loadingRun || starting) return;
    setPausedProgress(progressPaused ? null : { run, apolloProgress });
  }

  const selectService = useCallback((id) => {
    setServiceId(id);
    setStage("setup");
    setSearch("");
  }, []);

  const newScan = useCallback(() => {
    setRun(null);
    setSelectedIds([]);
    setSearch("");
    setNotice("");
    setStage("setup");
  }, []);

  const toggleSelected = useCallback((id) => {
    setSelectedIds((current) => current.includes(id)
      ? current.filter((value) => value !== id)
      : [...current, id]);
  }, []);

  const selectFiltered = useCallback(() => {
    setSelectedIds(filtered.map(({ id }) => id));
  }, [filtered]);

  const clearSelection = useCallback(() => setSelectedIds([]), []);

  const lookupSelected = useCallback(async (mode) => {
    if (!run?.id || !selectedIds.length || bulkLookup || !canReview(run) || (mode === "apollo" && !hasApolloFields)) return;
    const selected = run.results.filter((item) => selectedIds.includes(item.id));
    const failures = [];
    let apolloFailures = 0;
    let skippedApollo = 0;
    const apolloIds = mode === "apollo" ? selected.map(({ id }) => id) : null;
    if (apolloIds) setApolloRun({ runId: run.id, ids: apolloIds, processed: 0, failed: 0 });
    setBulkLookup({ mode, completed: 0, total: selected.length });
    setNotice("");
    for (let index = 0; index < selected.length; index += 1) {
      const item = selected[index];
      setBulkLookup({ mode, completed: index, total: selected.length });
      try {
        const updated = await opportunitiesService.findContact(run.id, item.id, "", mode, undefined,
          mode === "apollo" ? apolloOptions : undefined);
        if (mode === "apollo") {
          if (updated.contact?.apolloLookup?.skipped) skippedApollo += 1;
          else if (updated.contact?.apolloLookup?.status === "failed") apolloFailures += 1;
        }
        setRun((current) => current ? {
          ...current,
          results: current.results.map((result) => result.id === updated.id ? updated : result),
        } : current);
        if (mode === "apollo" && updated.contact?.errorCode === "BILLING.LIMIT.CREDITS_EXHAUSTED") {
          setApolloRun(null);
          setSelectedIds(selected.slice(index + 1).map(result => result.id));
          setBulkLookup(null);
          setNotice(updated.contact.message || "Apollo credits are exhausted for this billing cycle.");
          return;
        }
      } catch (error) {
        apolloFailures += 1;
        failures.push(`${item.name}: ${error.message || "lookup failed"}`);
      }
      if (apolloIds) setApolloRun({ runId: run.id, ids: apolloIds, processed: index + 1, failed: apolloFailures });
    }
    setSelectedIds([]);
    setBulkLookup(null);
    if (apolloIds) {
      const processed = selected.length - skippedApollo - apolloFailures;
      setNotice(`Apollo: ${processed} processed · ${skippedApollo} already enriched and skipped${apolloFailures ? ` · ${apolloFailures} failed` : ""}.`);
    } else {
      setNotice(failures.length
        ? `${selected.length - failures.length} of ${selected.length} lookups finished. ${failures.length} failed: ${failures[0]}`
        : `${selected.length} selected lead${selected.length === 1 ? "" : "s"} processed.`);
    }
  }, [run, selectedIds, bulkLookup, apolloOptions, hasApolloFields]);

  const saveSelected = useCallback(async () => {
    if (!run?.id || !selectedIds.length || saving || !canReview(run)) return;
    setSaving(true);
    setNotice("");
    try {
      const result = await opportunitiesService.saveSelected(run.id, selectedIds);
      setRun(result.run);
      setSelectedIds([]);
      setNotice(`${result.savedCount} ${result.savedCount === 1 ? "opportunity" : "opportunities"} saved.`);
    } catch (error) {
      setNotice(error.message || "Could not save the selected opportunities.");
    } finally {
      setSaving(false);
    }
  }, [run?.id, run?.status, selectedIds, saving]);

  return {
    stage, setStage, services, serviceId, service, selectService, maxRecords, setMaxRecords,
    config, loading, loadingRun, starting, saving, bulkLookup, apolloProgress, apolloOptions, setApolloOption, hasApolloFields, run, setRun, results, filtered,
    search, setSearch, selectedIds, notice, setNotice,
    canStart, startScan, newScan, toggleSelected, selectFiltered,
    clearSelection, lookupSelected, saveSelected,
    stopping, progressPaused, cancelRun, toggleProgressUpdates, recordLimitError, loadFailed, retryLoad: () => setLoadAttempt(value => value + 1),
    progressSnapshot: progressPaused ? pausedProgress : { run, apolloProgress },
  };
}

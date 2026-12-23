import { useEffect, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
﻿import { Link, useNavigate } from "react-router-dom";
import { Activity, ArrowLeft, ArrowRight, Building2, ChevronDown, Clock, Database, Download, Globe2, Info, Play, RefreshCw, Users, X } from "lucide-react";
import useAuth from "../../Auth/Hooks/useAuth";
import PanelShell from "../../Panel/components/PanelShell";
import { PANEL_CONFIG } from "../../Panel/panelConfig";
import { ROUTES, USER_ROLES } from "../../../constants/routes";
import useDataEnrichment from "../Hooks/useDataEnrichment";
import ToggleSwitch from "../components/ToggleSwitch";
import StatCard from "../components/StatCard";
import StageHeader from "../components/StageHeader";
import OpportunitySavedHistory from "../../Opportunities/Components/OpportunitySavedHistory";
import DashboardBackLink, { useDashboardOrigin } from "../../Dashboard/components/DashboardBackLink";
import { businessHistoryService } from "../Services/dataEnrichment.service";
import { businessPhones } from "../businessPhones";
import "../../Opportunities/Opportunities.css";
import "../dataEnrichment.css";

const sources = { maps: "Business discovery", linkedin: "LinkedIn", instagram: "Instagram", web: "Public web" };
const apolloLabels = { enriched: "Enriched", partial: "Partial", "no-match": "Not found", "needs-review": "Needs review", "missing-domain": "Company website required", unavailable: "Apollo unavailable" };
const pageSize = 25;
const sourceStatus = { starting: "Starting", queued: "Waiting", running: "Running", completed: "Complete", partial: "Partial results", failed: "Failed", cancelled: "Cancelled" };

function showElapsed(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return minutes ? `${minutes}m ${remainder}s` : `${remainder}s`;
}

function CollectionProgressBar({ label, value, total, active }) {
  return <div className={`de-collection-meter${active ? " is-active" : ""}`}>
    <progress aria-label={label} value={value} max={Math.max(total, 1)}/>
  </div>;
}

function CollectionDropdown({ id, label, value, options, onChange, disabled = false }) {
  const selected = options.find((option) => option.value === value) ?? options[0];
  function close(dropdown) {
    dropdown.open = false;
    dropdown.querySelector("summary").focus();
  }

  return (
    <details className="de-source-filter" onKeyDown={(event) => {
      if (event.key === "Escape" && event.currentTarget.open) {
        event.preventDefault();
        close(event.currentTarget);
      }
    }}>
      <summary id={id} className="de-input" aria-label={`${label}. ${selected.label}`} aria-disabled={disabled || undefined}
        onClick={event => { if (disabled) event.preventDefault(); }}>
        {selected.label} <ChevronDown size={17} />
      </summary>
      <div className="de-source-filter-options" role="group" aria-label={label}>
        {options.map((option) => (
          <button key={option.value} type="button" disabled={disabled} aria-pressed={option.value === value} onClick={(event) => {
            onChange(option.value);
            close(event.currentTarget.closest("details"));
          }}>{option.label}</button>
        ))}
      </div>
    </details>
  );
}

function SourceProgress({ progress, leads, onRetry, retryDisabled }) {
  const notices = progress.flatMap(({ source, status, issues = [], stats }) => {
    const name = sources[source] || source;
    const messages = issues.map((message) => ({ source, name, message }));
    if (stats?.raw > 0 && leads?.filter((lead) => lead.sourceId === source).length === 0) {
      messages.push({ source, name, message: stats.raw === 1
        ? "1 result came back and was excluded by the location or lead checks."
        : `${stats.raw} results came back and were excluded by the location or lead checks.` });
    } else if (status === "completed" && stats?.raw === 0) {
      messages.push({ source, name, message: "The actor finished its searches and returned no results for these search terms." });
    }
    return messages;
  });
  return (
    <>
    <ul className="de-source-options de-source-progress-list" aria-label="Collection status by source">
      {progress.map(({ source, status, limit, canRetry, waitingForCapacity, waitingForFallback, searchProgress, activeSearch }) => (
        <li key={source} className="de-source-progress-item">
          <div className="de-run-pill">
          {sources[source]} · {waitingForCapacity ? "Waiting for Apify capacity" : waitingForFallback ? "Fallback queued" : sourceStatus[status]} · {leads && !["starting", "queued", "running"].includes(status)
            ? `${leads.filter((lead) => lead.sourceId === source).length} found` : `up to ${limit}`}
          </div>
          {searchProgress && <small className="de-search-progress">
            {searchProgress.finished}/{searchProgress.planned} searches finished
            {activeSearch?.actor && ` · ${activeSearch.actor}${activeSearch.fallback ? " fallback" : ""}`}
            {activeSearch && ` · ${activeSearch.waitingForStatus ? "Checking Apify status" : activeSearch.processing ? "Reading results" : "Current search"} ${showElapsed(activeSearch.elapsedSeconds)}`}
          </small>}
          {canRetry && onRetry && <button type="button" className="de-btn de-btn--sm de-source-retry"
            disabled={retryDisabled} onClick={() => onRetry(source)}>Retry {sources[source]}</button>}
        </li>
      ))}
    </ul>
    {notices.length > 0 && <div className="de-source-notices" role="status" aria-label="Source notes">
      {notices.map(({ source, name, message }, index) => (
        <details key={`${source}-${index}`} className="de-source-notice">
          <summary><Info size={14} /><strong>{name}:</strong> {message.length > 170 ? `${message.slice(0, 167)}…` : message}</summary>
          {message.length > 170 && <p>{message}</p>}
        </details>
      ))}
    </div>}
    </>
  );
}

function ProgressCard({ name, description, status, count, total, detail, active, icon: Icon, gold }) {
  return (
    <article className="de-progress-card">
      <div className="de-progress-brand">
        <span className={gold ? "de-integration-icon de-integration-icon--gold" : "de-integration-icon"}><Icon size={21} /></span>
        <div><strong>{name}</strong><small>{description}</small></div>
        <span className="de-run-pill">{status}</span>
      </div>
      <CollectionProgressBar label={`${name} progress`} value={count} total={total} active={active} />
      <strong>{detail ?? `${count} lookups finished`}</strong>
    </article>
  );
}

export default function DataEnrichmentPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const draftKey = `gtm:data-enrichment:${user?.id ?? user?._id ?? user?.email ?? "session"}`;
  const navigationState = useLocation().state;
  const fromDashboard = useDashboardOrigin();
  const [searchParams, setSearchParams] = useSearchParams();
  const recommendationId = searchParams.get('recommendationId');
  const [cachedSetup] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(`${draftKey}:workspace`));
      return searchParams.get('view') === 'setup' ? saved : null;
    } catch { return null; }
  });
  const restoredSetup = navigationState?.draftKey === draftKey ? navigationState.collectionSetup :
    cachedSetup?.recommendationId === recommendationId ? cachedSetup : undefined;
  const data = useDataEnrichment(`${draftKey}:apollo-options`, restoredSetup);
  const [showHistory, setShowHistory] = useState(() =>
    !["setup", "progress", "leads"].includes(searchParams.get("view")) && !searchParams.has("recommendationId"));
  const { job, collecting, filteredLeads, activeLead, selected } = data;
  const { job: progressJob, leads: progressLeads } = data.progressSnapshot;
  const keywordError = data.campaignId ? data.keywordError : "";
  const locationError = data.campaignId ? data.locationError : "";
  const audienceError = data.campaignId ? data.audienceError : "";
  const step = showHistory ? -1 : data.step;

  const [findBusinessContacts, setFindBusinessContacts] = useState(() => restoredSetup?.findBusinessContacts ?? true);
  const collectBusinesses = data.sources.includes("maps");
  const setCollectBusinesses = (enabled) => data.setSources(enabled
    ? [...new Set([...data.sources, "maps"])]
    : data.sources.filter((id) => id !== "maps"));
  const [page, setPage] = useState(0);
  const visiblePage = Math.min(page, Math.max(0, Math.ceil(filteredLeads.length / pageSize) - 1));
  const finished = ["completed", "failed", "cancelled"].includes(job?.status);
  const apifyProgress = (job?.sourceProgress ?? []).filter(({ source }) => Boolean(sources[source]));
  const displayProgress = (progressJob?.sourceProgress ?? []).filter(({ source }) => Boolean(sources[source]));
  const knownStats = displayProgress.filter(({ stats }) => stats);
  const countStat = (key) => knownStats.length ? knownStats.reduce((sum, { stats }) => sum + (stats[key] ?? 0), 0) : "—";
  const apolloCount = progressLeads.filter(({ apollo }) => apollo).length;
  const completedSources = displayProgress.filter(({ status }) => !["starting", "queued", "running"].includes(status)).length;
  const searchProgress = displayProgress.reduce((total, source) => ({
    planned: total.planned + (source.searchProgress?.planned ?? 0),
    finished: total.finished + (source.searchProgress?.finished ?? 0),
  }), { planned: 0, finished: 0 });
  const sourceTotal = displayProgress.length || data.sources.length;
  const collectionDone = searchProgress.planned ? searchProgress.finished : completedSources;
  const collectionTotal = searchProgress.planned || sourceTotal;
  const collectionDetail = `${collectionDone}/${collectionTotal} ${searchProgress.planned ? "searches" : "sources"} finished`;
  const animateCollection = data.scraping && !data.progressPaused && !data.stopping;
  const apifyState = { failed: "Failed", cancelled: "Cancelled", completed: "Complete" }[progressJob?.status] || "Processing";
  const apolloConnectionMessage = data.providerStatusFailed
    ? "Could not load Apollo settings. Refresh the page to try again."
    : !data.providers ? "Checking Apollo settings?"
    : "Apollo API key is missing from the running backend.";
  const apolloState = !findBusinessContacts ? "Off" : data.enriching ? "Processing" : apolloCount ? "Complete"
    : data.providers?.apolloConfigured ? "Queued" : "Unavailable";
  const apolloSelectionCount = data.leads.filter((lead) => selected.includes(lead.id)).length;
  const hasSelectionWithoutWorkEmail = data.leads.some((lead) => selected.includes(lead.id) && !lead.apollo?.email);
  const collectionSetup = {
    campaignId: data.campaignId, keywordText: data.keywordText, location: data.location,
    maxRecords: data.maxRecords, audienceDescription: data.audienceDescription,
    sources: data.sources, criteriaSource: data.criteriaSource, findBusinessContacts,
  };

  useEffect(() => {
    if (data.loading || showHistory || data.step !== 0) return;
    try {
      localStorage.setItem(`${draftKey}:workspace`, JSON.stringify({ ...collectionSetup, recommendationId }));
    } catch { /* Setup remains available for the current visit. */ }
  }, [draftKey, recommendationId, data.loading, showHistory, data.step, data.campaignId, data.keywordText,
    data.location, data.maxRecords, data.audienceDescription, data.sources.join(','), data.criteriaSource, findBusinessContacts]);

  useEffect(() => {
    const next = new URLSearchParams(searchParams);
    const view = showHistory ? "history" : data.step === 1 ? "progress" : data.step === 2 ? "leads" : "setup";
    if (view === "history" && !fromDashboard) next.delete("view");
    else next.set("view", view);
    if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace: true });
  }, [showHistory, data.step, searchParams, setSearchParams, fromDashboard]);

  function saveDraft() {
    const { campaignId, keywordText, location, maxRecords, audienceDescription, apolloOptions, sources } = data;
    try {
      window.localStorage.setItem(draftKey, JSON.stringify({ campaignId, keywordText, location, maxRecords, audienceDescription, apolloOptions, sources, findBusinessContacts }));
      data.setNotice("Draft saved on this browser.");
    } catch {
      data.setNotice("The draft could not be saved on this browser.");
    }
  }

  function loadDraft() {
    try {
      const draft = JSON.parse(window.localStorage.getItem(draftKey));
      if (!draft) return data.setNotice("No draft is saved on this browser.");
      if (draft.campaignId && !data.selectCampaign(draft.campaignId)) {
        return data.setNotice("This draft needs a campaign with an approved AI recommendation in saved history.");
      }
      data.setKeywordText(draft.keywordText);
      data.setLocation(draft.location);
      data.setMaxRecords(draft.maxRecords);
      data.setAudienceDescription(draft.audienceDescription);
      data.setApolloOptions(draft.apolloOptions);

      setFindBusinessContacts(draft.findBusinessContacts !== false);
      if (Array.isArray(draft.sources)) data.setSources(draft.sources);
      data.setNotice("Draft restored.");
    } catch {
      data.setNotice("The draft could not be restored.");
    }
  }

  async function handleLogout() {
    await logout();
    navigate(ROUTES.home, { replace: true });
  }

  return (
    <PanelShell config={PANEL_CONFIG[USER_ROLES.business]} user={user} onLogout={handleLogout}>
      <div className="de-page de-business-workspace">
        <DashboardBackLink />
        {step === 0 && !fromDashboard && (
          <Link to={ROUTES.aiRecommendations} className="de-btn de-btn--text de-setup-back"><ArrowLeft size={16} /> Back to AI Recommendations</Link>
        )}
        <div className="de-page-head">
          <div>
            <h1>Data &amp; Enrichment</h1>
            <p>Find public business listings, review the results and save the leads you want.</p>
          </div>
          <div className="de-head-actions">
            {data.scraping && <span className="de-run-pill"><Activity size={14} /> {data.stopping ? "Stopping collection" : "Collection running"}</span>}
            {!showHistory && <button type="button" className="de-btn de-btn--outline" disabled={collecting || data.loading || data.saving} onClick={() => {
              setPage(0);
              data.setStep(0);
              data.selectCampaign(data.campaignId);
            }}>
              <RefreshCw size={15} /> New run
            </button>}
          </div>
        </div>

        <StageHeader step={step} onStep={(index) => {
          setShowHistory(index === -1);
          if (index !== -1) data.setStep(index);
        }} disabled={(index) =>
          index !== -1 && (data.loading || ((index === 1 || index === 2) && !job && !data.starting))
        } />

        {data.scraping && (step === 0 || step === 2) && <div className="de-notice" role="status">
          <Info size={17}/><span>Collection is running. You can review this page while Start, Save and Enrich wait for it to finish.</span>
        </div>}

        {showHistory && <Link to={ROUTES.leadQualification} className="de-btn de-btn--outline">Continue to Lead Qualification <ArrowRight size={15} /></Link>}
        {showHistory && <OpportunitySavedHistory api={businessHistoryService} viewKey={draftKey} runLabel="collection" itemLabel="Business lead"
          formatDate={(value) => new Date(value).toLocaleString()}
          onNewScan={() => {
            setShowHistory(false);
            data.setStep(collecting ? 1 : 0);
            if (!collecting && data.campaignId) data.selectCampaign(data.campaignId);
          }} />}

        {data.notice && (
          <div className="de-notice" role="status">
            <Info size={17} />
            <span>{data.notice}</span>
            <button type="button" onClick={() => data.setNotice("")} aria-label="Dismiss"><X size={15} /></button>
          </div>
        )}
        {data.loadFailed && <button type="button" className="de-btn de-btn--outline" onClick={data.retryLoad}>Retry workspace</button>}
        {step === 0 && data.providers?.apifyConfigured === false && <p role="alert" className="de-notice">Apify is unavailable. Ask an administrator to configure the provider.</p>}

        {step === 0 && job?.status === "failed" && apifyProgress.some(({ canRetry }) => canRetry) && (
          <section className="de-card">
            <SourceProgress progress={apifyProgress} leads={data.leads} onRetry={data.retrySource} retryDisabled={collecting} />
          </section>
        )}
        {data.loading ? <p role="status">Loading collection workspace…</p> : step === 0 && (
          <form className="de-workflow-setup" onSubmit={(event) => {
            event.preventDefault();
            data.startCollection();
          }}>
            <div className="de-intro-card">
              <div className="de-intro-copy">
                <strong>Apify collection ? Apollo enrichment</strong>
                <h2>Build a focused data collection run</h2>
                <p>Find businesses in your selected locations, review the results, and enrich the leads you save.</p>
              </div>
              <div className="de-intro-art" aria-hidden="true"><span><Database size={32} /></span></div>
            </div>
            <fieldset className="de-setup-columns de-setup-fields" disabled={collecting || data.saving} aria-label="Collection settings">
            <div className="de-setup-main de-card">
            <div className="de-card-heading">
              <div><h2>Collection setup</h2><p>Choose a campaign and search for businesses in your selected locations.</p></div>

            </div>

            <span className="de-field-label">Campaign</span>
            <CollectionDropdown id="de-campaign" label="Campaign" value={data.campaignId}
              options={[{ value: "", label: "Select a campaign with an approved plan" }, ...data.campaigns.map(({ id, name }) => ({
                value: id, label: name || "Untitled campaign",
              }))]} onChange={data.selectCampaign} disabled={collecting || data.saving} />
            {!data.loading && !data.campaigns.length && <p><Link to={ROUTES.aiRecommendations}>Approve an AI recommendation</Link> to make its campaign available here.</p>}
            <p role="status">
              {data.criteriaSource && `Prefilled from ${data.criteriaSource}`}
            </p>

            <span id="de-source-label" className="de-field-label">Data sources</span>
            <div className="de-source-options" role="group" aria-labelledby="de-source-label">
              {Object.entries(sources).map(([id, label]) => (
                <label key={id} className={data.sources.includes(id) ? "de-source-chip is-selected" : "de-source-chip"}>
                  <input type="checkbox" checked={data.sources.includes(id)} disabled={data.providers?.sources?.[id]?.preferences?.enabled === false} onChange={() => data.toggleSource(id)} />
                  {id === "maps" ? <Database size={15} /> : <Globe2 size={15} />}
                  {data.providers?.sources?.[id]?.preferences?.name || label}
                </label>
              ))}
            </div>
            <small>Choose one or more sources.</small>

            <label className="de-field-label" htmlFor="de-keyword">Business search terms and keywords</label>
            <textarea id="de-keyword" className="de-textarea" value={data.keywordText} onChange={(event) => data.setKeywordText(event.target.value)}
              required rows={4} aria-describedby="de-keyword-hint" aria-invalid={Boolean(keywordError)} />
            <small id="de-keyword-hint" className={keywordError ? "de-field-error" : undefined}>{keywordError || "Apify uses these business types and search phrases. Enter one per line, up to 20."}</small>

            <div className="de-form-row">
              <div>
                <label className="de-field-label" htmlFor="de-market">Locations in Pakistan</label>
                <textarea id="de-market" className="de-textarea" value={data.location}
                  onChange={(event) => data.setLocation(event.target.value)}
                  rows={3} aria-describedby="de-market-hint" aria-invalid={Boolean(locationError)}
                  required minLength={2} maxLength={604} />
                <small id="de-market-hint" className={locationError ? "de-field-error" : undefined}>{locationError || "Enter one city or area and city per line, up to five. Each location adds searches."}</small>
              </div>
              <div>
                <label className="de-field-label" htmlFor="de-limit">Maximum records</label>
                <input id="de-limit" className="de-input" type="number" min={1} max={1000} value={data.maxRecords} onChange={(event) => data.setMaxRecords(event.target.value)} aria-invalid={Boolean(data.limitError)} aria-describedby="de-limit-hint" required />
                <small id="de-limit-hint" className={data.limitError ? "de-field-error" : undefined}>{data.limitError || "Up to 1,000 records across selected sources. Matches and source limits determine the final total."}</small>
              </div>
            </div>

            <label className="de-field-label" htmlFor="de-audience">Audience / opportunity description *</label>
            <textarea id="de-audience" className="de-textarea de-audience-input" rows={2} maxLength={1000} required
              value={data.audienceDescription} onChange={(event) => data.setAudienceDescription(event.target.value)}
              aria-invalid={Boolean(audienceError)} aria-describedby={audienceError ? "de-audience-error" : undefined} />
            {audienceError && <small id="de-audience-error" className="de-field-error">{audienceError}</small>}
            <section className="de-scope">
  
              <div className="de-card-heading">
  
                <h3>Apify collection scope</h3>
  
                {collecting || data.saving
                  ? <button type="button" className="de-btn de-btn--outline de-btn--sm" disabled>Configure scrapers <ArrowRight size={14}/></button>
                  : <Link className="de-btn de-btn--outline de-btn--sm" to={ROUTES.apifyScrapers}
                    state={{ draftKey, collectionSetup }}>Configure scrapers <ArrowRight size={14} /></Link>}
  
              </div>
  
              <div className="de-option-row">
  
                <div><strong>Public business pages</strong><small>Business listings from selected sources.</small></div>
  
                <ToggleSwitch label="Collect public business pages" checked={collectBusinesses} onChange={setCollectBusinesses} />
  
              </div>
  
            </section>
            </div>
            <aside className="de-side-stack">
              <section className="de-card de-apollo-settings">
                <div className="de-integration-title"><span className="de-integration-icon"><Building2 size={21} /></span><h2>Apollo enrichment</h2></div>
                <p>{data.providers?.apolloConfigured ? "Look up contacts for your selected results before saving." : apolloConnectionMessage}</p>
                <div className="de-option-row">
                  <div><strong>Find business contacts</strong><small>Use Apollo on selected businesses, including LinkedIn results with a company website.</small></div>
                  <ToggleSwitch label="Find business contacts" checked={findBusinessContacts} onChange={setFindBusinessContacts} />
                </div>
                {findBusinessContacts && Object.entries({ role: "Job title and company", email: "Verified work email", phone: "Company office phone", mobile: "Apollo direct mobile (uses credits)", skip: "Skip already enriched" }).map(([key, label]) => (
                  <div className="de-option-row" key={key}><strong>{label}</strong><ToggleSwitch label={label} checked={data.apolloOptions[key]}
                    onChange={(checked) => data.setApolloOptions({ ...data.apolloOptions, [key]: checked })} /></div>
                ))}
              </section>
              <section className="de-estimate-card">
                <h3>Run estimate</h3>
                <div className="de-estimate-metrics">
                  <div><strong>Up to {Number(data.maxRecords || 0).toLocaleString()}</strong><small>Requested records</small></div>
                  <div><strong>2 stages</strong><small>Collect then enrich</small></div>
                </div>
                <p className="de-estimate-note">Sources and API limits affect results and timing.</p>
              </section>
              <p className="de-responsible-note"><Info size={16} />Review collected leads, then select businesses to enrich with Apollo.</p>
            </aside>
            <div className="de-footer-actions de-setup-actions">
              <Link to={ROUTES.campaigns} className="de-btn de-btn--text">Back to Campaigns</Link>
              <button type="button" className="de-btn de-btn--outline" onClick={loadDraft}>Load draft</button>
              <button type="button" className="de-btn de-btn--outline" onClick={saveDraft}>Save draft</button>
              <button type="submit" className="de-btn de-btn--primary" disabled={!data.canStart}><Play size={15} /> Start collection</button>
            </div>
            </fieldset>
          </form>
        )}

        {step === 1 && (
          <section aria-live="polite">
            <div className="de-live-head">
              <div><h2>Collection progress</h2><p>{(job?.keywords ?? data.keywords).join(", ")} ? {job?.location ?? data.location}</p></div>
              {data.progressPaused && <span className="de-run-pill">Display paused. Collection still running.</span>}
            </div>
            <div className="de-progress-grid">
              <ProgressCard name="Apify" description="Public data collection" icon={Database}
                status={data.stopping ? "Stopping" : apifyState === "Processing" ? "Collecting" : apifyState}
                count={collectionDone} total={collectionTotal} detail={collectionDetail} active={animateCollection} />
              <ProgressCard name="Apollo" description="Contact enrichment" icon={Building2} gold
                status={data.enriching ? "Enriching" : apolloCount ? "Lookups available" : "Awaiting review"}
                count={apolloCount} total={progressLeads.length} />
            </div>
            <div className="de-card de-live-table">
              <h3>Collection breakdown</h3>
              {[
                ["Business contacts", "Apollo contact lookup", progressLeads.filter(({ apollo }) => apollo?.name).length, apolloState, apolloCount, progressLeads.length],
                ["Public business pages", `${collectionDetail} · Business records available for review`, progressLeads.length, apifyState, collectionDone, collectionTotal],
                ["Job title and company", "Apollo contact details", progressLeads.filter(({ apollo }) => apollo?.title || apollo?.company).length, apolloState, apolloCount, progressLeads.length],
                ["Work email and office phone", "Apollo contact details", progressLeads.filter(({ apollo }) => apollo?.email || apollo?.phone).length, apolloState, apolloCount, progressLeads.length],
              ].map(([title, subtitle, count, status, done, total]) => (
                <div key={title} className="de-task-row">
                  <span className="de-task-icon"><Database size={17} /></span>
                  <div className="de-task-info">
                    <strong>{title}</strong><small>{subtitle}</small>
                    <CollectionProgressBar label={`${title} progress`} value={done} total={total}
                      active={title === "Public business pages" ? animateCollection : data.enriching && !data.progressPaused} />
                  </div>
                  <strong className="de-task-count">{count ?? "?"}</strong>
                  <span className="de-status" data-state={status.toLowerCase()}>{status}</span>
                </div>
              ))}
              <SourceProgress progress={displayProgress} leads={progressLeads} onRetry={data.retrySource} retryDisabled={collecting} />
            </div>
            <div className="de-stat-grid">
              <StatCard icon={Users} tone="gold" label="Duplicates detected" value={countStat("duplicates")} note="Within each processed source" />
              <StatCard icon={Clock} tone="blue" label="Incomplete records" value={progressLeads.filter((lead) => !lead.location || !lead.website).length} note="Missing address or website" />
              <StatCard icon={X} tone="rose" label="Invalid / skipped" value={countStat("skipped")} note="Excluded by source validation" />
            </div>
            <div className="de-footer-actions">
              <button type="button" className="de-btn de-btn--text" onClick={() => data.setStep(0)}><ArrowLeft size={16} /> {collecting ? "View setup" : "Edit setup"}</button>
              <span className="de-footer-spacer" />
              <button type="button" className="de-btn de-btn--outline" disabled={!job || data.starting || finished || data.stopping} onClick={data.toggleProgressUpdates}>{data.progressPaused ? "Resume display" : "Pause display"}</button>
              <button type="button" className="de-btn de-btn--outline de-btn--danger" disabled={!job || data.starting || finished || data.stopping} onClick={data.cancelRun}>{data.stopping ? "Stopping..." : "Cancel run"}</button>
              <button type="button" className="de-btn de-btn--primary" disabled={!job && !data.starting} onClick={() => data.setStep(2)}>Review collected leads <ArrowRight size={16} /></button>
            </div>
          </section>
        )}

        {step === 2 && !job && <p role="status">Waiting for collection to start.</p>}
        {job && step === 2 && (
          <>
          <div className="de-result-summary">
            <span><strong>{data.leads.length}</strong>Total records</span>
            <span><strong>{data.leads.filter(({ apollo }) => apollo?.status === "enriched").length}</strong>Enriched</span>
            <span><strong>{data.leads.filter(({ apollo }) => apollo?.status === "partial").length}</strong>Partial</span>
            <span><strong>{data.leads.filter(({ apollo }) => apollo?.status === "no-match").length}</strong>Not found</span>
          </div>
          <section className="de-card de-leads-card">
            <div className="de-card-heading de-leads-heading">
              <div><h2>Enriched leads</h2><p>{(job.keywords ?? [job.keyword]).join(", ")} · {job.location} · {data.leads.length} found · {data.leads.filter((lead) => lead.saved).length} saved</p></div>
              <div className="de-table-actions">
              <button type="button" className="de-btn de-btn--primary de-btn--sm" onClick={data.handleExport} disabled={!data.canExport}>
                <Download size={14} /> {selected.length ? "Export selected" : "Export CSV"}
              </button>
                {job.reviewRequired && (data.scraping || finished && data.leads.length > 0) && (
                <button type="button" className="de-btn de-btn--primary de-btn--sm" onClick={data.enrichResults}
                  disabled={collecting || data.saving || data.enriching || !findBusinessContacts || !apolloSelectionCount || !data.providers?.apolloConfigured || !(data.apolloOptions.role || data.apolloOptions.email || data.apolloOptions.phone || data.apolloOptions.mobile)}>
                  {data.enriching ? "Enriching..." : `Enrich selected with Apollo${apolloSelectionCount ? ` (${apolloSelectionCount})` : ""}`}
                </button>
                )}
                {job.reviewRequired && (data.scraping || ["completed", "cancelled"].includes(job.status)) && (
                  <>
                    <button type="button" className="de-btn de-btn--primary de-btn--sm" disabled={collecting || !hasSelectionWithoutWorkEmail || data.saving || data.enriching} onClick={() => data.lookupEmail("fullenrich-email")}>Find work email only with FullEnrich</button>
                    <button type="button" className="de-btn de-btn--primary de-btn--sm" disabled={collecting || !selected.length || data.saving || data.enriching} onClick={() => data.lookupEmail("fullenrich")}>Find email and phone with FullEnrich</button>
                    <button type="button" className="de-btn de-btn--primary de-btn--sm" disabled={collecting || !selected.length || data.saving || data.enriching} onClick={() => data.lookupEmail("guess")}>Guess email</button>
                  </>
                )}
                {job.reviewRequired && (data.scraping || finished && data.leads.length > 0) && (
                  <button type="button" className="de-btn de-btn--primary de-btn--sm" onClick={data.saveResults}
                    disabled={collecting || data.saving || data.enriching || !apolloSelectionCount}>
                    {data.saving ? "Saving…" : "Save selected leads"}
                  </button>
                )}
              </div>
            </div>
            {step === 2 && apifyProgress.length > 0 && <SourceProgress progress={apifyProgress} leads={data.leads}
              onRetry={data.retrySource} retryDisabled={collecting || data.saving} />}
            <div className="de-table-toolbar">
              <input aria-label="Search collected leads" className="de-input" placeholder="Search name, company, email or address" value={data.query} onChange={(event) => { setPage(0); data.setQuery(event.target.value); }} />
              {job.sources?.filter((source) => sources[source]).length > 1 && (
                <CollectionDropdown label="Filter results by source" value={data.sourceFilter}
                  options={[{ value: "", label: "All sources" }, ...job.sources.filter((source) => sources[source]).map((source) => ({
                    value: source, label: sources[source],
                  }))]} onChange={(value) => { setPage(0); data.filterBySource(value); }} />
              )}
            </div>
            {filteredLeads.length > 0 && (
              <div className="de-results-actions">
                <button type="button" className="de-btn de-btn--outline de-btn--sm"
                  disabled={data.enriching} onClick={() => data.setSelected(filteredLeads.map(({ id }) => id))}>
                  {filteredLeads.length === data.leads.length ? "Select all" : "Select all filtered"} ({filteredLeads.length})
                </button>
                <button type="button" className="de-btn de-btn--text de-btn--sm"
                  disabled={!selected.length || data.enriching} onClick={() => data.setSelected([])}>
                  Clear selection
                </button>
              </div>
            )}
            <div className="de-table-wrap">
              <table className="de-table de-leads-table">
                <thead><tr><th scope="col">Select</th><th scope="col">Lead</th><th scope="col">Job title &amp; company</th><th scope="col">Email</th><th scope="col">Phone</th><th scope="col">Website</th><th scope="col">Source</th><th scope="col">Status</th></tr></thead>
                <tbody>
                  {filteredLeads.slice(visiblePage * pageSize, (visiblePage + 1) * pageSize).map((lead) => (
                    <tr key={lead.id} className={selected.includes(lead.id) ? "is-selected" : undefined}>
                      <td><input type="checkbox" checked={selected.includes(lead.id)} onChange={() => data.toggleLead(lead.id)} aria-label={`Select ${lead.name}`} /></td>
                      <td><div className="de-lead-identity">
                        <span aria-hidden="true">{(lead.apollo?.name || lead.name).trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join("").toUpperCase()}</span>
                        <div><button type="button" className="de-btn de-btn--text" onClick={() => data.setActiveLead(lead)}>{lead.apollo?.name || lead.name}</button>
                          {lead.apollo?.name && <small>{lead.name}</small>}</div>
                      </div></td>
                      <td className="de-lead-role">
                        <strong>{lead.apollo?.title || lead.jobTitle || lead.apollo?.company || lead.company || "—"}</strong>
                        {(lead.apollo?.title || lead.jobTitle) && (lead.apollo?.company || lead.company) && <small>{lead.apollo?.company || lead.company}</small>}
                      </td>
                      <td className="de-lead-email">
                        <span className="de-email-value" title={lead.apollo?.email || lead.sourceEmail || undefined}>
                          {lead.apollo?.email || lead.sourceEmail || lead.apollo?.emailCandidate || "—"}
                        </span>
                        {lead.apollo?.email && <small>{lead.apollo.emailSource || "Apollo"} · {lead.apollo.emailStatus || "verified"}</small>}
                        {!lead.apollo?.email && !lead.sourceEmail && lead.apollo?.emailCandidate && <small>Unverified candidate</small>}
                        {lead.apollo?.emailLookup?.field !== "mobile" && lead.apollo?.emailLookup?.message && <small>{lead.apollo.emailLookup.message}</small>}
                        {lead.sourceEmail && !lead.apollo?.email && <small>Public source; not verified</small>}
                      </td>
                      <td>{businessPhones(lead).map(({ key, number, source, status }) => (
                        <div key={key}><strong>{number}</strong><small>{[source, status].filter(Boolean).join(" · ")}</small></div>
                      ))}
                        {!lead.sourcePhone && !lead.apollo?.phone && !lead.apollo?.mobile && !lead.apollo?.apolloDirectPhones?.length && "—"}
                        {lead.apollo?.apolloMobileLookup?.message && <small>{lead.apollo.apolloMobileLookup.message}</small>}
                        {lead.apollo?.emailLookup?.field === "mobile" && lead.apollo.emailLookup.message && <small>{lead.apollo.emailLookup.message}</small>}
                      </td>
                      <td>{lead.website ? <a href={lead.website} target="_blank" rel="noreferrer">Website</a> : "—"}</td>
                      <td><a href={lead.profileUrl} target="_blank" rel="noreferrer">{lead.source}</a></td>
                      <td className="de-lead-status"><span className="de-status" data-state={lead.apollo?.status || "collected"}>{apolloLabels[lead.apollo?.status] || lead.status}</span>{lead.apollo?.message && <small>{lead.apollo.message}</small>}{lead.saved && <small>Saved to Leads</small>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!filteredLeads.length && <p className="de-empty">{data.sourceFilter && !data.leads.some((lead) => lead.sourceId === data.sourceFilter)
                ? `No businesses found from ${sources[data.sourceFilter]} in this run.`
                : data.leads.length ? "No businesses match this search."
                : collecting ? "Waiting for the remaining searches."
                : apifyProgress.some(({ status }) => status === "failed" || status === "partial")
                  ? "Some searches did not finish. Completed searches produced no matching businesses."
                  : "No businesses matched the selected locations."}</p>}
            </div>
            {filteredLeads.length > pageSize && (
              <nav className="de-table-toolbar" aria-label="Results pages">
                <button type="button" className="de-btn de-btn--outline" disabled={!visiblePage} onClick={() => setPage(visiblePage - 1)}>Previous</button>
                <span>{visiblePage * pageSize + 1}?{Math.min((visiblePage + 1) * pageSize, filteredLeads.length)} of {filteredLeads.length}</span>
                <button type="button" className="de-btn de-btn--outline" disabled={(visiblePage + 1) * pageSize >= filteredLeads.length} onClick={() => setPage(visiblePage + 1)}>Next</button>
              </nav>
            )}
            {job.reviewRequired && finished && data.leads.length > 0 && (
              <div className="de-table-toolbar">
                <Link to={ROUTES.leadQualification} className="de-btn de-btn--outline">Continue to Lead Qualification <ArrowRight size={15} /></Link>
              </div>
            )}
          </section>
          <div className="de-footer-actions">
            <button type="button" className="de-btn de-btn--text" onClick={() => data.setStep(1)}><ArrowLeft size={16} /> Back to progress</button>
          </div>
          </>
        )}

        {!showHistory && activeLead && (
          <section className="de-card" aria-label="Business details">
            <div className="de-card-heading">
              <div><h3>{activeLead.name}</h3><p>{activeLead.location || "Address unavailable"}</p></div>
              <button type="button" className="de-btn de-btn--outline de-btn--sm" onClick={() => data.setActiveLead(null)}>Done</button>
            </div>
            {activeLead.postContent && <p>{activeLead.postContent}</p>}
            {activeLead.website && <p><a href={activeLead.website} target="_blank" rel="noreferrer">Visit website</a></p>}
            <a href={activeLead.profileUrl} target="_blank" rel="noreferrer">View original result</a>
            {activeLead.apollo && <div className="de-branch-list">
              <h4>Enriched contact details</h4>
              <p>{apolloLabels[activeLead.apollo.status]}</p>
              {activeLead.apollo.message && <p>{activeLead.apollo.message}</p>}
              {[activeLead.apollo.name, activeLead.apollo.title, activeLead.apollo.company, activeLead.apollo.email].filter(Boolean).map((value, index) => <p key={index}>{value}</p>)}
              {businessPhones(activeLead).map(({ key, number, source }) => <p key={key}><strong>{number}</strong> · {source}</p>)}
            </div>}
            {activeLead.sourceId === "linkedin" && (
              <div className="de-branch-list">
                <h4>LinkedIn branch locations</h4>
                {activeLead.branches?.length ? (
                  <ul>{activeLead.branches.map(({ address, matches, headquarters }, index) => (
                    <li key={`${address}-${index}`}>
                      <strong>{address || "Address not listed"}</strong>
                      {headquarters && <span>Headquarters</span>}
                      {matches.map((target) => (
                        <span className="de-run-pill" key={target}>
                          {target.split(",").filter((part) => !/^\s*(Pakistan|PK)\s*$/i.test(part)).length > 1 ? "Area match" : "City match"} · {target}
                        </span>
                      ))}
                    </li>
                  ))}</ul>
                ) : <p>No branch locations available for this record.</p>}
              </div>
            )}
          </section>
        )}
      </div>
    </PanelShell>
  );
}

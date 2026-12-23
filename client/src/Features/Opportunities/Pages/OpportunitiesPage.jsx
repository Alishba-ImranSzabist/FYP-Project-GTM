import { useNavigate } from "react-router-dom";
import {
  ArrowLeft, ArrowRight, Building2, Clock3,
  Database, Download, ExternalLink, Info, MapPin, Play, Search, ShieldCheck,
  SlidersHorizontal, Users, X,
} from "lucide-react";
import useAuth from "../../Auth/Hooks/useAuth";
import PanelShell from "../../Panel/components/PanelShell";
import DashboardBackLink from "../../Dashboard/components/DashboardBackLink";
import { PANEL_CONFIG } from "../../Panel/panelConfig";
import { ROUTES, USER_ROLES } from "../../../constants/routes";
import { downloadCsv } from "../../../utils/downloadCsv";
import { businessPhones } from "../../DataEnrichment/businessPhones";
import ToggleSwitch from "../../DataEnrichment/components/ToggleSwitch";
import useOpportunities from "../Hooks/useOpportunities";
import OpportunityStepNav from "../Components/OpportunityStepNav";
import OpportunityEmptyState from "../Components/OpportunityEmptyState";
import OpportunitySavedHistory from "../Components/OpportunitySavedHistory";
import OpportunityProgress from "../Components/OpportunityProgress";
import "../Opportunities.css";

function displayDate(value) {
  if (!value) return "Date not provided";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function contactStatus(item) {
  const contact = item.contact || {};
  const lookups = [contact.emailLookup, contact.mobileLookup, item.websiteLookup, item.websiteContactLookup].filter(Boolean);
  if (lookups.some((lookup) => lookup.status === "pending")) return ["Processing", "info"];
  if (contact.emailLookup?.missingIdentity) return ["Needs review", "warn"];
  const statusLabels = {
    enriched: ["Enriched", "good"],
    partial: ["Partial", "warn"],
    "no-match": ["Not found", "missing"],
    "needs-review": ["Needs review", "warn"],
    "missing-domain": ["Company website required", "warn"],
    unavailable: ["Unavailable", "missing"],
  };
  if (statusLabels[contact.status]) return statusLabels[contact.status];
  if (contact.email || contact.mobile || contact.phone) return ["Enriched", "good"];
  if (item.sourceDetails?.email || item.sourceDetails?.phone) return ["Public contact", "good"];

  if (lookups.some((lookup) => ["needs-review", "rejected"].includes(lookup.status))) return ["Needs review", "warn"];
  if (lookups.some((lookup) => ["not-found", "no-contact"].includes(lookup.status))) return ["Not found", "missing"];
  if (lookups.some((lookup) => lookup.status === "unavailable")) return ["Unavailable", "missing"];
  return ["Not checked", "neutral"];
}

function exportOpportunities(items) {
  downloadCsv("gtm-opportunities.csv", [
    "Opportunity", "Source URL", "Company", "Location", "Company website", "Person", "Profile URL",
    "Email", "Email source", "Email verification", "Unverified email candidate",
    "Office phone", "Mobile", "Public listing phone", "Status", "Source",
  ], items.map((item) => {
    const contact = item.contact || {};
    const source = item.sourceDetails || {};
    return [
      item.name, item.sourceUrl, item.organizationName || source.organizationName || contact.company,
      item.location, item.companyWebsite, contact.name || source.personName, contact.profileUrl || source.profileUrl,
      contact.email || source.email, contact.email ? contact.emailSource : source.emailSource,
      contact.email ? contact.emailStatus : source.email ? "Public source" : "",
      contact.emailCandidates?.[0]?.email, contact.phone, contact.mobile, source.phone, contactStatus(item)[0], item.source || "Google Search",
    ];
  }));
}

export default function OpportunitiesPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const opportunitiesViewKey = `gtm:opportunity-apollo:${user?.id || user?._id || "session"}`;
  const data = useOpportunities(opportunitiesViewKey);
  const config = PANEL_CONFIG[USER_ROLES.serviceProvider];
  const serviceDetails = data.run?.service || data.service;
  const scanActive = ["starting", "running"].includes(data.run?.status);
  const scanCancelled = data.run?.status === "cancelled";
  const scanComplete = data.run?.status === "completed";
  const scanFailed = data.run?.status === "failed";
  const canReview = scanComplete || scanCancelled;
  const scanLabel = data.stopping ? "Stopping scan" : scanCancelled ? "Scan cancelled" : scanComplete ? "Scan complete" : scanFailed ? "Scan failed" : "Scan in progress";
  const scanTone = scanComplete ? "is-ready" : scanFailed ? "is-offline" : scanCancelled || data.stopping ? "is-queued" : "is-running";
  const progressRun = data.progressSnapshot.run;
  const controlsDisabled = !scanActive || data.loadingRun || data.starting || data.stopping;
  const exportableResults = data.selectedIds.length
    ? data.results.filter(({ id }) => data.selectedIds.includes(id))
    : data.filtered;

  const handleLogout = async () => {
    await logout();
    navigate(ROUTES.home, { replace: true });
  };

  return (
    <PanelShell config={config} user={user} onLogout={handleLogout}>
      <main className="opp-page">
        <DashboardBackLink />
        <header className="opp-page-head">
          <div>
            <span className="opp-eyebrow">SERVICE PROVIDER WORKSPACE</span>
            <h1>Opportunity Discovery</h1>
            <p>Find public requests for your active services, review the evidence, and save promising opportunities.</p>
          </div>
          <div className="opp-head-actions">
            {data.run && <span className={`opp-run-pill ${data.run.status === "completed" ? "is-complete" : ""}`}>
              <span /> {scanLabel}
            </span>}
            {data.stage !== "history" && <button type="button" className="opp-btn opp-btn--outline" disabled={data.loading || data.loadingRun || data.starting || data.run?.status === "starting" || data.run?.status === "running"} onClick={data.newScan}>
              New scan
            </button>}
          </div>
        </header>

        <OpportunityStepNav stage={data.stage}
          onStep={data.setStage} hasRun={Boolean(data.run)} />

        {data.notice && (
          <div className="opp-notice" role="status">
            <Info size={17} />
            <span>{data.notice}</span>
            <button type="button" onClick={() => data.setNotice("")} aria-label="Dismiss"><X size={15} /></button>
          </div>
        )}
        {data.loadFailed && <button type="button" className="opp-btn opp-btn--outline" onClick={data.retryLoad}>Retry workspace</button>}

        {data.loading && <p className="opp-loading" role="status">Loading your active services and scraper settings…</p>}

        {data.stage === "history" && <OpportunitySavedHistory
          viewKey={opportunitiesViewKey}
          onNewScan={() => data.setStage("setup")} formatDate={displayDate}
          onRemove={(updated) => data.setRun((current) => current?.id === updated.id ? updated : current)} />}

        {!data.loading && data.stage === "setup" && (
          <section className="opp-workflow">
            {data.run && ["starting", "running"].includes(data.run.status) && (
              <div className="opp-notice" role="status">
                <Info size={17} />
                <span>The current scan keeps running while you view setup. Scraper criteria apply to the next scan; Apollo options are used when you request enrichment.</span>
              </div>
            )}
            <div className="opp-intro">
              <div>
                <span className="opp-kicker"><Search size={14} /> APIFY OPPORTUNITY SEARCH</span>
                <h2>Find requests that fit your service</h2>
                <p>Choose an active service and record limit. The scan uses that service’s description, keywords, and locations.</p>
              </div>
              <div className="opp-intro-icon"><Database size={30} /></div>
            </div>

            {data.services.length === 0 ? (
              <section className="opp-card opp-no-services">
                <Building2 size={26} />
                <h2>No active services yet</h2>
                <p>Create and activate a service before searching for matching opportunities.</p>
                <button type="button" className="opp-btn opp-btn--primary" onClick={() => navigate(`${ROUTES.serviceNew}?fresh=1`)}>
                  Add a service <ArrowRight size={15} />
                </button>
              </section>
            ) : (
              <>
                <div className="opp-setup-grid">
                  <section className="opp-card opp-service-setup">
                    <div className="opp-card-heading">
                      <div><span className="opp-label">SCAN SETUP</span><h2>Choose a service</h2><p>Select which active service Apify should search opportunities for.</p></div>
                      <span className="opp-count-tag">{data.services.length} active</span>
                    </div>

                    <label className="opp-field-label" htmlFor="opp-service">Active service</label>
                    <select id="opp-service" className="opp-input" value={data.serviceId} onChange={(event) => data.selectService(event.target.value)} disabled={data.loadingRun}>
                      {data.services.map((service) => <option key={service.id} value={service.id}>{service.name || "Untitled service"}</option>)}
                    </select>

                    {data.service && (
                      <div className="opp-service-detail">
                        <div className="opp-service-detail__head">
                          <div><span className="opp-label">SERVICE DETAILS</span><h3>{data.service.name}</h3></div>
                          <button type="button" className="opp-text-btn" onClick={() => navigate(ROUTES.serviceEdit.replace(":id", data.service.id))}>Edit service <ExternalLink size={13} /></button>
                        </div>
                        {data.service.description && <p>{data.service.description}</p>}
                        <div className="opp-detail-row"><strong>Keywords</strong><div className="opp-tags">{(data.service.keywords || []).length
                          ? data.service.keywords.map((keyword) => <span key={keyword}>{keyword}</span>)
                          : <small>No service keywords saved</small>}</div></div>
                        <div className="opp-detail-row"><strong>Locations</strong><div className="opp-tags">{(data.service.locations || []).length
                          ? data.service.locations.map((location) => <span key={location}><MapPin size={11} /> {location}</span>)
                          : <small>No locations saved</small>}</div></div>
                      </div>
                    )}

                    <div className="opp-divider" />
                    <label className="opp-field-label" htmlFor="opp-record-limit">Maximum records</label>
                    <div className="opp-limit-row">
                      <input id="opp-record-limit" className="opp-input" type="number" min="1" max={data.config?.maxResults || 1000} value={data.maxRecords} aria-invalid={Boolean(data.recordLimitError)} onChange={(event) => data.setMaxRecords(event.target.value)} />
                      <small>Maximum {Number(data.config?.maxResults || 1000).toLocaleString()} results per scan.</small>
                    </div>
                    {data.recordLimitError && <p role="alert" className="field__error">{data.recordLimitError}</p>}
                    <div className="opp-scraper-link">
                      <div><strong>Apify scrapers</strong><small>Google Search, LinkedIn and Instagram run separately, each with its own fallback.</small></div>
                      <button type="button" className="opp-btn opp-btn--outline opp-btn--small" onClick={() => navigate(ROUTES.opportunityApifyScrapers)}>
                        <SlidersHorizontal size={14} /> Configure
                      </button>
                    </div>
                    <section className="opp-provider-card opp-apify-source">
                      <div className="opp-provider-card__title">
                        <span className="opp-provider-icon"><Database size={20} /></span>
                        <div><span className="opp-label">DATA SOURCE</span><h3>Apify</h3></div>
                        <span className={`opp-state ${data.config?.apifyConfigured ? "is-ready" : "is-offline"}`}>{data.config?.apifyConfigured ? "Ready" : "Unavailable"}</span>
                      </div>
                      <p>{data.config?.apifyConfigured
                        ? `${data.config.actors?.filter(({ preferences }) => preferences.enabled).length || 0} scraper(s) enabled. Results are saved to this scan for review.`
                        : "Apify is not configured on the server. Ask your administrator to check the server configuration."}</p>
                      {data.config?.apifyConfigured && !data.config.actors?.some(({ preferences }) => preferences.enabled) &&
                        <p className="opp-warning">Enable at least one scraper in Apify settings before starting a scan.</p>}
                    </section>
                  </section>

                  <aside className="opp-setup-aside">
                    <section className="opp-provider-card" aria-labelledby="opp-apollo-settings">
                      <div className="opp-provider-card__title">
                        <span className="opp-provider-icon"><Users size={20} aria-hidden="true" /></span>
                        <div><h3 id="opp-apollo-settings">Apollo enrichment</h3></div>
                      </div>
                      {[
                        ["role", "Job title and company"],
                        ["email", "Verified work email"],
                        ["phone", "Work phone (company office)"],
                        ["skip", "Skip already enriched"],
                      ].map(([key, label]) => (
                        <div className="opp-apollo-option" key={key}>
                          <span>{label}</span>
                          <ToggleSwitch label={label} checked={data.apolloOptions[key]}
                            onChange={(enabled) => data.setApolloOption(key, enabled)} />
                        </div>
                      ))}
                      <p>Only missing enabled fields are checked when skip is on.</p>
                    </section>
                    <section className="opp-estimate-card">
                      <span>SCAN SUMMARY</span>
                      <div><strong>{Number(data.maxRecords || 0).toLocaleString()}</strong><small>Maximum records</small></div>
                      <div><strong>{data.service?.keywords?.length || 0}</strong><small>Service keywords</small></div>
                      <div><strong>{data.service?.locations?.length || 0}</strong><small>Target locations</small></div>
                      <p>Actual results depend on public search data and scraper availability.</p>
                    </section>
                    <p className="opp-responsible-note"><ShieldCheck size={16} /> Review each public source before contacting anyone. Missing details are not invented.</p>
                  </aside>
                </div>
                <div className="opp-actions">
                  <button type="button" className="opp-btn opp-btn--ghost" onClick={() => navigate(ROUTES.services)}><ArrowLeft size={15} /> My Services</button>
                  <span />
                  <button type="button" className="opp-btn opp-btn--primary" disabled={!data.canStart} onClick={data.startScan}>
                    <Play size={15} /> {data.starting ? "Starting scan…" : "Start opportunity scan"}
                  </button>
                </div>
              </>
            )}
          </section>
        )}

        {data.stage === "scanning" && (
          <section className="opp-card opp-progress-panel" aria-live="polite">
            <div className="opp-stage-heading">
              <div><span className="opp-label">{data.run && !scanActive ? "DISCOVERY SUMMARY" : "LIVE SCAN"}</span>
                <h2>{scanComplete ? "Discovery complete" : scanCancelled || scanFailed || data.stopping ? scanLabel : "Searching for opportunities"}</h2>
                <p>{serviceDetails?.name || "Selected service"} · Started {displayDate(data.run?.createdAt)}</p></div>
              <span className={`opp-state ${scanTone}`}>
                <Clock3 size={14} /> {scanCancelled || data.stopping ? scanLabel : progressRun?.actorStatus || data.run?.status || "Starting"}
              </span>
            </div>
            {data.progressPaused && <div className="opp-notice" role="status"><Info size={17} /><span>Display paused. Collection still running.</span></div>}
            <OpportunityProgress run={progressRun} apolloProgress={data.progressSnapshot.apolloProgress} />
            <div className="opp-progress-summary">
              {[
                { label: "Results collected", value: progressRun?.results?.length ?? 0, icon: Database, tone: "teal" },
                { label: "Duplicates detected", value: progressRun?.stats?.duplicates, icon: Users, tone: "gold" },
                { label: "Incomplete records", value: progressRun?.stats?.incomplete, icon: Clock3, tone: "blue" },
                { label: "Invalid / skipped", value: progressRun?.stats?.invalidSkipped, icon: X, tone: "rose" },
              ].map(({ label, value, icon: Icon, tone }) => (
                <div key={label}>
                  <span className={`opp-stat-icon opp-stat-icon--${tone}`} aria-hidden="true"><Icon size={20} /></span>
                  <div className="opp-stat-content">
                    <span>{label}</span>
                    <strong>{value ?? "—"}</strong>
                  </div>
                </div>
              ))}
            </div>
            <div className="opp-actions">
              <button type="button" className="opp-btn opp-btn--ghost" onClick={() => data.setStage("setup")}><ArrowLeft size={15} /> Open setup</button>
              <span />
              <button type="button" className="opp-btn opp-btn--outline" disabled={controlsDisabled} aria-pressed={data.progressPaused} onClick={data.toggleProgressUpdates}>{data.progressPaused ? "Resume display" : "Pause display"}</button>
              <button type="button" className="opp-btn opp-btn--outline opp-btn--danger" disabled={controlsDisabled} onClick={data.cancelRun}>{data.stopping ? "Stopping..." : "Cancel run"}</button>
              <button type="button" className="opp-btn opp-btn--outline" disabled={!data.run || scanActive || data.stopping || data.loadingRun} onClick={() => data.setStage("results")}>View opportunities <ArrowRight size={15} /></button>
            </div>
          </section>
        )}

        {data.stage === "results" && data.run && (
          <section className="opp-results">
            <div className="opp-stage-heading">
              <div><span className="opp-label">SCAN RESULTS</span><h2>Opportunities</h2>
                <p>{serviceDetails?.name || "Selected service"} · {displayDate(data.run.createdAt)} · {data.results.length} found</p></div>
              <span className={`opp-state ${scanTone}`}>{scanLabel}</span>
            </div>

            <section className="opp-card opp-results-card">
              <div className="opp-card-heading opp-results-heading">
                <div><h3>Public opportunities</h3><p>Select leads to save or find contacts. Guess email can use Apollo to find a person.</p></div>
                <button type="button" className="opp-btn opp-btn--primary opp-btn--small"
                  disabled={!exportableResults.length} onClick={() => exportOpportunities(exportableResults)}>
                  <Download size={15} /> {data.selectedIds.length ? "Export selected" : "Export CSV"}
                </button>
              </div>
              <div className="opp-table-toolbar">
                <button type="button" className="opp-btn opp-btn--outline opp-btn--small" disabled={!data.filtered.length || data.bulkLookup} onClick={data.selectFiltered}>
                  Select all ({data.filtered.length})
                </button>
                {data.selectedIds.length > 0 && <button type="button" className="opp-btn opp-btn--text opp-btn--small" disabled={data.bulkLookup} onClick={data.clearSelection}>Clear selection</button>}
                <label className="opp-search"><Search size={15} /><input aria-label="Search opportunities" value={data.search} onChange={(event) => data.setSearch(event.target.value)} placeholder="Search title, company, location…" /></label>
              </div>
              {data.selectedIds.length > 0 && (
                <div className="opp-bulk-actions" aria-label="Actions for selected leads">
                  <strong>{data.bulkLookup
                    ? `${data.bulkLookup.mode === "apollo" ? "Apollo" : data.bulkLookup.mode === "fullenrich" ? "FullEnrich" : "Email guess"}: ${data.bulkLookup.completed}/${data.bulkLookup.total}`
                    : `${data.selectedIds.length} lead${data.selectedIds.length === 1 ? "" : "s"} selected`}</strong>
                  <button type="button" className="opp-btn opp-btn--primary opp-btn--small" disabled={data.saving || data.bulkLookup || !canReview} onClick={data.saveSelected}>
                    {data.saving ? "Saving…" : "Save selected leads"}
                  </button>
                  <button type="button" className="opp-btn opp-btn--primary opp-btn--small" disabled={data.saving || data.bulkLookup || !canReview || !data.hasApolloFields}
                    title={data.hasApolloFields ? undefined : "Enable an Apollo field in Choose service"} onClick={() => data.lookupSelected("apollo")}>
                    {data.bulkLookup?.mode === "apollo" ? "Apollo lookup…" : "Enrich by Apollo"}
                  </button>
                  <button type="button" className="opp-btn opp-btn--primary opp-btn--small" disabled={data.saving || data.bulkLookup || !canReview} onClick={() => data.lookupSelected("fullenrich")}>
                    {data.bulkLookup?.mode === "fullenrich" ? "FullEnrich lookup…" : "FullEnrich email & phone"}
                  </button>
                  <button type="button" className="opp-btn opp-btn--primary opp-btn--small" disabled={data.saving || data.bulkLookup || !canReview} onClick={() => data.lookupSelected("guess")}>
                    {data.bulkLookup?.mode === "guess" ? "Checking emails…" : "Guess email"}
                  </button>
                </div>
              )}
              <div className="opp-table-wrap">
                <table className="opp-table opp-discovery-table">
                  <thead><tr><th scope="col">Select</th><th scope="col">Opportunity</th><th scope="col">Company / location</th><th scope="col">Company website</th><th scope="col">Person / LinkedIn</th><th scope="col">Email</th><th scope="col">Office phone / mobile</th><th scope="col">Source</th><th scope="col">Status</th></tr></thead>
                  <tbody>
                    {data.filtered.map((item) => {
                      const email = item.contact?.email || item.sourceDetails?.email || item.contact?.emailCandidates?.[0]?.email;
                      const emailSource = item.contact?.email ? item.contact.emailSource : item.sourceDetails?.email ? item.sourceDetails.emailSource : "Unverified candidate";
                      const emailLookup = item.contact?.emailLookup;
                      const emailMessage = emailLookup?.source === "OpenLeads" && emailLookup.status === "needs-review"
                        ? emailLookup.missingIdentity === "domain" ? "No official company website could be confirmed."
                          : "No named contact was found for this company."
                        : emailLookup?.message || item.contact?.message || "No email result yet";
                      const phones = businessPhones({ apollo: item.contact, sourcePhone: item.sourceDetails?.phone, sourcePhoneLabel: item.sourceDetails?.phoneSource });
                      const personName = item.contact?.name || item.sourceDetails?.personName;
                      const profile = [item.contact?.profileUrl, item.sourceDetails?.profileUrl].find((url) =>
                        /^https:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[a-z0-9_%.-]+(?:[/?#]|$)/i.test(url || ""));
                      const [statusLabel, statusTone] = contactStatus(item);
                      return (
                        <tr key={item.id}>
                          <td><input type="checkbox" checked={data.selectedIds.includes(item.id)} onChange={() => data.toggleSelected(item.id)} aria-label={`Select ${item.name}`} /></td>
                          <td><div className="opp-table-title"><strong>{item.name}</strong></div>
                            <small>{["Company prospect", "Instagram prospect"].includes(item.category) ? item.category : item.posted}</small></td>
                          <td><strong>{item.organizationName || item.sourceDetails?.organizationName || item.contact?.company || "Company not listed"}</strong><small><MapPin size={11} /> {item.location || "Location not listed"}</small></td>
                          <td>{item.companyWebsite
                            ? <><a className="opp-source-link" href={item.companyWebsite} target="_blank" rel="noreferrer">Open website <ExternalLink size={12} /></a>
                              {item.companyWebsiteSource && <small>{item.companyWebsiteSource}</small>}</>
                            : "Not found"}</td>
                          <td>
                            <strong>{personName || "Name not found"}</strong>
                            {profile && <small><a className="opp-source-link" href={profile} target="_blank" rel="noreferrer">LinkedIn profile <ExternalLink size={12} /></a></small>}
                          </td>
                          <td className="opp-email-cell">{email
                            ? <><strong>{email}</strong><small>{emailSource || "Source not recorded"}{item.contact?.emailStatus ? ` · ${item.contact.emailStatus}` : ""}</small></>
                            : <><span>Not found</span><small>{emailMessage}</small></>}</td>
                          <td className="opp-phone-cell">
                            {phones.length ? phones.map(({ key, number, source }) => <div key={key}><strong>{number}</strong><small>{source}</small></div>) : <span>Not found</span>}
                            {item.contact?.mobileLookup?.message && <small>{item.contact.mobileLookup.message}</small>}
                          </td>
                          <td className="opp-result-source">
                            <a href={item.sourceUrl} target="_blank" rel="noreferrer">{item.category === "Company prospect" ? (item.sourceUrl.startsWith("https://www.linkedin.com/showcase/") ? "LinkedIn Showcase page" : "LinkedIn company page") : item.source || "Google Search"} <ExternalLink size={12} /></a>
                            {item.handle && <small>{item.handle}</small>}
                          </td>
                          <td><span className={`opp-status-tag opp-status-tag--${statusTone}`}>{statusLabel}</span></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {!data.filtered.length && <OpportunityEmptyState message={data.results.length ? "No opportunities match these filters." : data.run.status === "failed" ? "This scan did not complete successfully. Check the scan message above, then try again." : "No results were returned for this scan. Try another active service or review its keywords and locations."} />}
              </div>
            </section>

            <div className="opp-actions">
              <button type="button" className="opp-btn opp-btn--ghost" onClick={() => data.setStage("setup")}><ArrowLeft size={15} /> Back to setup</button>
              <span />
              <button type="button" className="opp-btn opp-btn--primary" disabled={data.run.status === "starting" || data.run.status === "running"} onClick={data.newScan}>
                <Search size={15} /> Run another scan
              </button>
            </div>
          </section>
        )}

      </main>
    </PanelShell>
  );
}

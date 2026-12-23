import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, Bookmark, ExternalLink, Plus, Trash2 } from "lucide-react";
import { opportunitiesService } from "../Services/opportunities.service";
import useConfirmation from "../../../Shared_Components/useConfirmation";
import { useDashboardOrigin } from "../../Dashboard/components/DashboardBackLink";

export default function OpportunitySavedHistory({
  onNewScan, onRemove, formatDate, api = opportunitiesService,
  runLabel = "scan", itemLabel = "Opportunity", viewKey: storageKey = "gtm:opportunity-history",
}) {
  const { confirm, confirmation } = useConfirmation();
  const fromDashboard = useDashboardOrigin();
  const [params, setParams] = useSearchParams();
  const [savedView] = useState(() => {
    if (fromDashboard) return { page: Number(params.get('historyPage')), scanId: params.get('historyId') };
    try { return JSON.parse(window.localStorage.getItem(`${storageKey}:history-view`)) || {}; }
    catch { return {}; }
  });
  const [page, setPage] = useState(() => Number.isInteger(savedView.page) && savedView.page > 0 ? savedView.page : 1);
  const [scanId, setScanId] = useState(() => typeof savedView.scanId === "string" ? savedView.scanId : "");
  const [loaded, setLoaded] = useState(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [removing, setRemoving] = useState("");
  const [removeError, setRemoveError] = useState("");
  const selectedViewKey = scanId || page;
  const view = loaded?.key === selectedViewKey ? loaded.value : null;

  useEffect(() => {
    try { window.localStorage.setItem(`${storageKey}:history-view`, JSON.stringify({ page, scanId })); }
    catch { /* Keep history usable if browser storage is unavailable. */ }
  }, [storageKey, page, scanId]);

  useEffect(() => {
    if (!fromDashboard) return;
    const next = new URLSearchParams(params);
    if (page > 1) next.set('historyPage', String(page));
    else next.delete('historyPage');
    if (scanId) next.set('historyId', scanId);
    else next.delete('historyId');
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
  }, [fromDashboard, params, setParams, page, scanId]);

  useEffect(() => {
    let current = true;
    setError("");
    const request = scanId ? api.savedRun(scanId) : api.savedHistory(page);
    request.then((value) => { if (current) setLoaded({ key: selectedViewKey, value }); })
      .catch((failure) => { if (current) setError(failure.message); });
    return () => { current = false; };
  }, [api, scanId, page, retry, selectedViewKey]);

  const link = (url, label) => url && /^https?:\/\//i.test(url)
    ? <a className="opp-source-link" href={url} target="_blank" rel="noreferrer">{label} <ExternalLink size={12} /></a>
    : null;

  async function removeScan(scan) {
    if (removing) return;
    setRemoving(scan.id);
    setRemoveError("");
    try {
      const updated = await api.removeSavedRun(scan.id);
      onRemove?.(updated);
      if (view.scans.length === 1 && page > 1) setPage(page - 1);
      else setRetry((value) => value + 1);
    } catch (failure) {
      setRemoveError(failure.message);
    } finally {
      setRemoving("");
    }
  }

  return (
    <section aria-labelledby="opp-history-heading">
      <div className="opp-stage-heading">
        <div>
          <h2 id="opp-history-heading">{scanId && view ? view.service.name : "Saved history"}</h2>
          <p>{scanId && view
            ? `${formatDate(view.createdAt)} · ${view.results.length} saved`
            : `Open a past ${runLabel} to review the leads you saved and their contact details.`}</p>
        </div>
        {scanId
          ? <button type="button" className="opp-btn opp-btn--outline" onClick={() => setScanId("")}><ArrowLeft size={16} /> Back to saved history</button>
          : <button type="button" className="opp-btn opp-btn--primary" onClick={onNewScan}><Plus size={16} /> New {runLabel}</button>}
      </div>
      {removeError && <p className="opp-notice" role="alert">{removeError}</p>}
      {error ? (
        <div className="opp-notice" role="alert">
          <span>{error}</span>
          <button type="button" className="opp-btn opp-btn--outline" onClick={() => setRetry((value) => value + 1)}>Retry</button>
        </div>
      ) : !view ? <p role="status">Loading saved opportunities…</p> : scanId ? (
        <div className="opp-card opp-results-card">
          <div className="opp-table-wrap">
            <table className="opp-table opp-history-table">
              <thead><tr><th scope="col">{itemLabel}</th><th scope="col">Company / location</th><th scope="col">Website</th><th scope="col">Person / LinkedIn</th><th scope="col">Email</th><th scope="col">Office phone / mobile</th></tr></thead>
              <tbody>
                {view.results.map((item) => {
                  const contact = item.contact || {};
                  const source = item.sourceDetails || {};
                  const candidate = contact.emailCandidate || contact.emailCandidates?.[0]?.email;
                  const email = contact.email || source.email || candidate;
                  const emailStatus = contact.email
                    ? [contact.emailSource, contact.emailStatus].filter(Boolean).join(" · ")
                    : source.email ? source.emailSource
                    : candidate ? "Unverified candidate" : "";
                  return (
                    <tr key={item.id}>
                      <td><strong>{item.name}</strong><small>{link(item.sourceUrl, "View original post")}</small></td>
                      <td><strong>{item.organizationName || source.organizationName || contact.company || "—"}</strong><small>{item.location}</small></td>
                      <td>{link(item.companyWebsite, "Open website") || "—"}<small>{item.companyWebsiteSource}</small></td>
                      <td><strong>{contact.name || source.personName || "—"}</strong><small>{link(contact.profileUrl || source.profileUrl, "LinkedIn profile")}</small></td>
                      <td className="opp-history-email">
                        <strong>{email || "—"}</strong>
                        {emailStatus && <small>{emailStatus}</small>}
                      </td>
                      <td>{item.phones ? (item.phones.length ? item.phones.map(({ key, number, source, status }) => (
                        <div key={key}><strong>{number}</strong><small>{[source, status].filter(Boolean).join(" · ")}</small></div>
                      )) : "—") : <>
                        {contact.mobile && <><strong>{contact.mobile}</strong><small>{["Mobile", contact.mobileSource].filter(Boolean).join(" · ")}</small></>}
                        {!contact.mobile && !contact.phone && !source.phone && "—"}
                        {(contact.phone || source.phone) && <div><strong>{contact.phone || source.phone}</strong><small>{contact.phone ? contact.phoneSource : source.phoneSource}</small></div>}
                      </>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : view.scans.length ? (
        <>
          <div className="opp-history-list">
            {view.scans.map((scan) => (
              <article key={scan.id} className="opp-card opp-history-card">
                <span className="opp-provider-icon"><Bookmark size={18} aria-hidden="true" /></span>
                <div><h3>{scan.service.name}</h3><p>{formatDate(scan.createdAt)} · {scan.savedCount} saved {scan.savedCount === 1 ? "lead" : "leads"}</p></div>
                <div className="opp-history-actions">
                  <button type="button" className="opp-btn opp-btn--outline" disabled={Boolean(removing)} onClick={() => setScanId(scan.id)}>View saved leads <ArrowRight size={16} /></button>
                  <button type="button" className="opp-btn opp-btn--outline opp-history-delete" disabled={Boolean(removing)} onClick={() => confirm({
                    title: `Remove ${scan.service.name} from saved history?`,
                    message: `The original ${runLabel} and its contact details will still be available.`,
                    action: 'Remove from history',
                  }, () => removeScan(scan))}>
                    <Trash2 size={16} /> {removing === scan.id ? "Deleting…" : "Delete"}
                  </button>
                </div>
              </article>
            ))}
          </div>
          {(page > 1 || view.hasMore) && <div className="opp-actions">
            <button type="button" className="opp-btn opp-btn--outline" disabled={page === 1 || Boolean(removing)} onClick={() => setPage(page - 1)}>Previous</button>
            <button type="button" className="opp-btn opp-btn--outline" disabled={!view.hasMore || Boolean(removing)} onClick={() => setPage(page + 1)}>Next</button>
          </div>}
        </>
      ) : <div className="opp-card opp-no-services"><Bookmark size={24} /><h3>No saved leads yet</h3><p>After a {runLabel}, select the leads you want to keep and choose Save selected leads.</p></div>}
      {confirmation}
    </section>
  );
}

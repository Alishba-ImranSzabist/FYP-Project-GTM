import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Database, ShieldCheck } from "lucide-react";

import useAuth from "../../Auth/Hooks/useAuth";
import PanelShell from "../../Panel/components/PanelShell";
import { PANEL_CONFIG } from "../../Panel/panelConfig";
import { ROUTES, USER_ROLES } from "../../../constants/routes";
import { opportunitiesService } from "../Services/opportunities.service";
import useScraperSettingsDraft from "../../DataEnrichment/Hooks/useScraperSettingsDraft";
import "../../DataEnrichment/dataEnrichment.css";

export default function OpportunityApifySettingsPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const config = PANEL_CONFIG[USER_ROLES.serviceProvider];
  const [sources, setSources] = useState(null);
  const { settings, setSettings, loadSettings, markSaved } = useScraperSettingsDraft(`gtm:service-scrapers:${user?.id || user?._id}`);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    opportunitiesService.config()
      .then(({ actors }) => {
        if (!active) return;
        setSources(actors);
        loadSettings(Object.fromEntries(actors.map(({ actorId, preferences }) => [actorId, preferences])));
      })
      .catch((failure) => { if (active) setError(failure.message || "Could not load scraper settings."); });
    return () => { active = false; };
  }, []);

  function change(id, field, value) {
    setSaved(false);
    setSettings((current) => ({ ...current, [id]: { ...current[id], [field]: value } }));
  }

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      await opportunitiesService.saveSettings(settings);
      markSaved(settings);
      setSaved(true);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setSaving(false);
    }
  }

  const handleLogout = async () => {
    await logout();
    navigate("/", { replace: true });
  };

  return (
    <PanelShell config={config} user={user} onLogout={handleLogout}>
      <main className="de-page de-scraper-settings-page de-business-workspace">
        <button
          type="button"
          className="de-btn de-btn--text de-back-to-data"
          onClick={() => navigate(`${ROUTES.opportunities}?stage=setup`)}
        >
          <ArrowLeft size={16}/> Back to Opportunity Discovery
        </button>

        <header className="de-page-head">
          <div>
            <span className="de-eyebrow"><Database size={14}/> DATA SOURCE SETTINGS</span>
            <h1>Apify Scraper Configuration</h1>
            <p>Configure Google Search, LinkedIn and Instagram scrapers for service scans.</p>
          </div>
          <span className="de-run-pill">Apify settings</span>
        </header>

        <section className="de-scraper-page-intro">
          <div className="de-scraper-page-intro__icon"><Database size={23}/></div>
          <div>
            <strong>Choose a service and record limit in Opportunity Discovery</strong>
            <p>Each enabled source runs separately. Priority controls the primary and fallback within each source.</p>
          </div>
        </section>

        {error && <p role="alert">{error}</p>}
        {!sources && !error && <p role="status">Loading scrapers…</p>}
        {sources && (
          <form onSubmit={save} className="de-scraper-list" aria-label="Configured Apify Actors">
            {sources.map((source) => {
              const id = source.actorId;
              return (
                <article key={id} className="de-scraper-card">
                  <div className="de-scraper-card__top">
                    <h2>{settings[id].name || source.name}</h2>
                    <span className="de-run-pill">{source.source === "linkedin" ? "LinkedIn companies" : source.source === "instagram" ? "Instagram" : "Google Search results"}</span>
                  </div>
                  <dl className="de-scraper-grid de-config-values">
                    <div className="de-scraper-field">
                      <label>Scraper name<input className="de-input" value={settings[id].name} required maxLength={80} onChange={(event) => change(id, "name", event.target.value)} /></label>
                    </div>
                    <div className="de-scraper-field">
                      <dt>Apify Actor ID</dt><dd><code>{source.actorId}</code></dd>
                    </div>
                    <div className="de-scraper-field">
                      <label><input type="checkbox" checked={settings[id].enabled} onChange={(event) => change(id, "enabled", event.target.checked)} /> Enabled</label>
                    </div>
                    <div className="de-scraper-field">
                      <label>Start priority<input className="de-input" type="number" min="1" max={sources.length} required value={settings[id].order} onChange={(event) => change(id, "order", Number(event.target.value))} /></label>
                    </div>
                    <div className="de-scraper-field de-scraper-field--wide">
                      <label>Maximum records for this source<input className="de-input" type="number" min="1" max="1000" required value={settings[id].maxRecords} onChange={(event) => change(id, "maxRecords", Number(event.target.value))} /></label>
                    </div>
                  </dl>
                  <details className="de-example-input">
                    <summary>Actor input JSON example</summary>
                    <pre className="de-scraper-json">{JSON.stringify(source.exampleInput, null, 2)}</pre>
                  </details>
                </article>
              );
            })}
            <div className="de-footer-actions">
              <button className="de-btn de-btn--primary" disabled={saving}>Save changes</button>
              {saved && <span role="status">Scraper settings saved.</span>}
            </div>
          </form>
        )}

        <div className="de-scraper-page-note">
          <ShieldCheck size={16}/>
          <span>Actor IDs and API credentials are managed on the server. Start a scan from Opportunity Discovery.</span>
        </div>
      </main>
    </PanelShell>
  );
}

import { Building2, Camera, Search, UserRound } from "lucide-react";

const states = {
  queued: ["Queued", "queued"],
  running: ["Running", "running"],
  completed: ["Complete", "ready"],
  partial: ["Complete with errors", "queued"],
  failed: ["Failed", "offline"],
  cancelled: ["Cancelled", "queued"],
  skipped: ["Skipped", "queued"],
  "not-included": ["Not included", "queued"],
  idle: ["Awaiting selection", "queued"],
};

export function OpportunityProgressCard({ name, description, icon: Icon, status, completed, total, detail }) {
  const [label, tone] = states[status];
  const progress = status === "running" && !total ? undefined : completed;
  return (
    <article className="opp-progress-card">
      <div className="opp-progress-card__heading">
        <span className="opp-provider-icon"><Icon size={19} aria-hidden="true" /></span>
        <div><h3>{name}</h3><p>{description}</p></div>
        <span className={`opp-state is-${tone}`}>{label}</span>
      </div>
      <progress aria-label={`${name} progress`} max={total || 1} value={progress} />
      <p>{detail}</p>
    </article>
  );
}

function ApolloProgressCard({ progress, collecting = false }) {
  const status = !progress ? collecting ? "queued" : "idle"
    : progress.completed < progress.total ? "running"
    : progress.failed === progress.total ? "failed"
    : progress.failed ? "partial" : "completed";
  return <OpportunityProgressCard name="Apollo" description="Contact enrichment" icon={UserRound}
    status={status} completed={progress?.completed ?? 0} total={progress?.total}
    detail={progress ? `${progress.completed} of ${progress.total} lookups finished${progress.failed ? ` Â· ${progress.failed} failed` : ""}`
      : "Runs after you select opportunities for enrichment."} />;
}

export default function OpportunityProgress({ run, apolloProgress }) {
  const collecting = ["starting", "running"].includes(run?.status);
  const sources = [
    { source: "web", name: "Google Search", description: "Public service requests", scraperLabel: "Google Search scraper", icon: Search },
    { source: "linkedin", name: "Apify LinkedIn", description: "Company prospects", scraperLabel: "LinkedIn company-search scraper", icon: Building2 },
    { source: "instagram", name: "Apify Instagram", description: "Public profiles and reels", scraperLabel: "Instagram public-profile scraper", icon: Camera },
  ].map((source) => ({
    ...source,
    status: "not-included",
    found: 0,
    ...run?.sourceProgress?.find((item) => item.source === source.source),
  }));
  const includedSources = sources.filter(({ status }) => status !== "not-included");
  const finishedSources = includedSources.filter(({ status }) => ["completed", "failed", "skipped", "cancelled"].includes(status)).length;
  return (
    <>
      <div className="opp-progress-track">
        <progress aria-label="Sources finished" max={includedSources.length || 1} value={finishedSources} />
        <small>{finishedSources} of {includedSources.length} sources finished</small>
      </div>
      <div className="opp-progress-cards">
        {sources.map(({ source, name, description, icon, status, found, fallback }) => (
          <OpportunityProgressCard key={source} name={name} icon={icon} status={status}
            description={description}
            completed={status === "completed" ? 1 : 0}
            detail={fallback ? `${found} results collected Â· Fallback actor` : `${found} results collected`} />
        ))}
        <ApolloProgressCard progress={apolloProgress} collecting={collecting} />
      </div>
      <section className="opp-collection-progress" aria-labelledby="opp-collection-progress-title">
        <h3 id="opp-collection-progress-title">Collection progress</h3>
        <ul>
          {sources.map(({ source, name, scraperLabel, icon: Icon, status, found, fallback, message }) => (
            <li key={source}>
              <span className="opp-provider-icon"><Icon size={17} aria-hidden="true" /></span>
              <div><strong>{name}</strong>
                <small>{fallback ? `Fallback: ${scraperLabel}` : scraperLabel}</small>
                {message && <small className="opp-source-message">{message}</small>}
              </div>
              <span>{found} found</span>
              <span className={`opp-state is-${states[status][1]}`}>{states[status][0]}</span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

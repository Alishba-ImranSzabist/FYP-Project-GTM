import { useEffect, useState } from "react";
import { useSearchParams } from 'react-router-dom';
import { ArrowRight, Bookmark, Trash2 } from "lucide-react";
import Button from "../../../Shared_Components/Button";
import useConfirmation from "../../../Shared_Components/useConfirmation";
import FormAlert from "../../Auth/components/FormAlert";
import { campaignService } from "../../Campaigns/Services/campaign.service";
import { recommendationApiService } from "../Services/recommendationApi.service.js";

export default function RecommendationHistory({ onOpen, onRemoved, busy = false }) {
  const { confirm, confirmation } = useConfirmation();
  const [params, setParams] = useSearchParams();
  const requestedPage = Number(params.get('page'));
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const [history, setHistory] = useState(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [opening, setOpening] = useState(null);
  const [removing, setRemoving] = useState("");

  useEffect(() => {
    let active = true;
    recommendationApiService.history(page)
      .then((data) => {
        if (!Array.isArray(data?.recommendations) || !Number.isSafeInteger(data.pages)) throw new Error('Saved history response was incomplete. Please retry.');
        if (active) setHistory(data);
      })
      .catch((failure) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [page, retry]);

  useEffect(() => {
    if (!opening) return;
    let active = true;
    campaignService.get(opening.campaignId)
      .then(({ campaign }) => { if (active) onOpen(opening, campaign); })
      .catch((failure) => {
        if (!active) return;
        if (failure.status === 404) onOpen(opening, null);
        else {
          setOpening(null);
          setError(failure.message);
        }
      });
    return () => { active = false; };
  }, [opening, onOpen]);

  function load(nextPage) {
    setHistory(null);
    setError("");
    if (nextPage === page) setRetry((value) => value + 1);
    else {
      const next = new URLSearchParams(params);
      if (nextPage === 1) next.delete('page'); else next.set('page', String(nextPage));
      setParams(next);
    }
  }

  async function remove(item) {
    if (removing) return;
    setRemoving(item.id);
    setError("");
    try {
      await recommendationApiService.removeFromHistory(item.id);
      onRemoved?.(item.id);
      load(history.recommendations.length === 1 && page > 1 ? page - 1 : page);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setRemoving("");
    }
  }

  return (
    <section className="air-history" aria-labelledby="air-history-title">
      <header className="air-history__heading">
        <h1 id="air-history-title">Saved recommendations</h1>
        <p>Open a saved draft or approved campaign plan.</p>
      </header>
      <FormAlert message={error} />
      {error && !history && <Button variant="outline" size="sm" onClick={() => load(page)}>Try again</Button>}
      {!history && !error && <p role="status">Loading saved recommendations…</p>}
      {history?.recommendations.length === 0 && <p className="pnl-card air-history__row">No saved recommendations yet.</p>}
      {history?.recommendations.map((item) => (
        <article key={item.id} className="pnl-card air-history__row">
          <Bookmark size={20} aria-hidden="true" />
          <div>
            <h2>{item.campaignName}</h2>
            <p className="air-history__meta">
              <span className={`air-history__status ${item.reviewStatus === "approved" ? "is-approved" : "is-draft"}`}>
                {item.reviewStatus === "approved" ? "Saved · Approved" : "Saved as draft"}
              </span>
              <time dateTime={item.generatedAt}>{new Date(item.generatedAt).toLocaleString()}</time>
            </p>
          </div>
          <Button variant="outline" size="sm" icon={ArrowRight} disabled={Boolean(busy || opening || removing)} onClick={() => {
            setError("");
            setOpening(item);
          }}>{opening?.id === item.id ? "Opening…" : "View recommendation"}</Button>
          <Button variant="outline" size="sm" icon={Trash2} className="air-history__delete"
            disabled={Boolean(busy || opening || removing)} loading={removing === item.id}
            aria-label={`Delete saved recommendation for ${item.campaignName}`}
            onClick={() => confirm({
              title: 'Remove saved recommendation?',
              message: `The recommendation for ${item.campaignName} will be removed from saved history.`,
              action: 'Remove recommendation',
            }, () => remove(item))}>Delete</Button>
        </article>
      ))}
      {history?.pages > 1 && (
        <nav className="air-top-nav" aria-label="Saved recommendation pages">
          <Button variant="outline" size="sm" disabled={page <= 1 || Boolean(opening || removing)} onClick={() => load(page - 1)}>Previous</Button>
          <span>Page {page} of {history.pages}</span>
          <Button variant="outline" size="sm" disabled={page >= history.pages || Boolean(opening || removing)} onClick={() => load(page + 1)}>Next</Button>
        </nav>
      )}
      {confirmation}
    </section>
  );
}

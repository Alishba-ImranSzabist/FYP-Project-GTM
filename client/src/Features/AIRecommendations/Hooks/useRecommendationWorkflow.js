import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { campaignService } from "../../Campaigns/Services/campaign.service";
import { AI_RECOMMENDATION_LIMITS, AI_RECOMMENDATION_STYLES, DEFAULT_RECOMMENDATION_STYLE } from "../recommendationSettings.js";
import { getRecommendationReadiness } from "../recommendationValidation.js";
import { recommendationApiService } from "../Services/recommendationApi.service.js";
import { draftCreationId } from "../../../utils/wizardDraftRecovery.js";

const isId = value => typeof value === "string" && /^[a-f\d]{24}$/i.test(value);
const isStyle = value => AI_RECOMMENDATION_STYLES.some(style => style.id === value);
const validResult = item => item && isId(item.id) && isId(item.campaignId) &&
  item.overview && Array.isArray(item.sections) && item.sections.length > 0 &&
  item.sections.every(section => section && typeof section.id === "string") &&
  ["pending", "draft", "approved", "rejected"].includes(item.reviewStatus || item.status);

function readView(key) {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  } catch { return {}; }
}

export default function useRecommendationWorkflow(owner) {
  const key = `gtm:recommendations:view:${owner}`;
  const [initial] = useState(() => readView(key));
  const view = useRef(initial);
  const [campaigns, setCampaigns] = useState([]);
  const [selectedCampaignId, setSelectedCampaignId] = useState(isId(initial.campaignId) ? initial.campaignId : "");
  const [aiModel, setAiModel] = useState(typeof initial.aiModel === "string" ? initial.aiModel : "auto");
  const [aiModels, setAiModels] = useState([]);
  const [modelOptionsError, setModelOptionsError] = useState("");
  const [recommendationStyle, setRecommendationStyle] = useState(isStyle(initial.style) ? initial.style : DEFAULT_RECOMMENDATION_STYLE);
  const [recommendation, setRecommendation] = useState(null);
  const [reviewStatus, setReviewStatus] = useState("pending");
  const [openedFromHistory, setOpenedFromHistory] = useState(initial.openedFromHistory === true);
  const [campaignsLoading, setCampaignsLoading] = useState(true);
  const [restoring, setRestoring] = useState(Boolean(isId(initial.recommendationId) || isId(initial.pendingId)));
  const [restoreError, setRestoreError] = useState("");
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [generating, setGenerating] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const busy = useRef(false);
  const active = useRef(true);
  const generationCounter = useRef(0);
  const campaignCounter = useRef(0);

  const saveView = useCallback(patch => {
    view.current = { ...view.current, ...patch };
    try { localStorage.setItem(key, JSON.stringify(view.current)); } catch { /* Browser storage may be unavailable. */ }
  }, [key]);

  const selectedCampaign = useMemo(() => campaigns.find(campaign => campaign.id === selectedCampaignId) || null, [campaigns, selectedCampaignId]);
  const readiness = useMemo(() => getRecommendationReadiness(selectedCampaign), [selectedCampaign]);

  const loadCampaigns = useCallback(async () => {
    const requestId = ++campaignCounter.current;
    setCampaignsLoading(true);
    setError("");
    try {
      const first = await campaignService.list({ page: 1, limit: AI_RECOMMENDATION_LIMITS.campaignsPerRequest });
      const items = [...first.campaigns];
      for (let page = 2; page <= first.pages; page++) {
        const result = await campaignService.list({ page, limit: AI_RECOMMENDATION_LIMITS.campaignsPerRequest });
        if (!active.current || requestId !== campaignCounter.current) return;
        items.push(...result.campaigns);
      }
      if (!active.current || requestId !== campaignCounter.current) return;
      setCampaigns(items);
      if (!view.current.recommendationId && !view.current.pendingId) {
        const selected = items.find(campaign => campaign.id === view.current.campaignId) ||
          items.find(campaign => campaign.status !== "completed") || items[0];
        setSelectedCampaignId(selected?.id || "");
        saveView({ campaignId: selected?.id || "" });
      }
    } catch (err) {
      if (active.current && requestId === campaignCounter.current) setError(err.message || "Unable to load your campaigns.");
    } finally {
      if (active.current && requestId === campaignCounter.current) setCampaignsLoading(false);
    }
  }, [saveView]);

  useEffect(() => {
    active.current = true;
    loadCampaigns();
    return () => { active.current = false; campaignCounter.current++; generationCounter.current++; };
  }, [loadCampaigns]);

  useEffect(() => {
    let live = true;
    recommendationApiService.models()
      .then(models => {
        if (!Array.isArray(models) || models.some(model => typeof model?.id !== "string")) throw new Error("Invalid model list.");
        if (!live) return;
        setAiModels(models);
        if (view.current.aiModel && view.current.aiModel !== "auto" && !models.some(model => model.id === view.current.aiModel)) {
          setAiModel("auto");
          saveView({ aiModel: "auto" });
        }
      })
      .catch(() => { if (live) setModelOptionsError("Model choices could not be loaded. Automatic is still available."); });
    return () => { live = false; };
  }, [saveView]);

  const setResult = useCallback((item, fromHistory = false) => {
    if (!validResult(item)) throw new Error("The recommendation response was incomplete. Please try again.");
    setRecommendation(item);
    setSelectedCampaignId(item.campaignId);
    setReviewStatus(item.reviewStatus || item.status);
    setRecommendationStyle(isStyle(item.recommendationStyle) ? item.recommendationStyle : DEFAULT_RECOMMENDATION_STYLE);
    setOpenedFromHistory(fromHistory);
    saveView({ recommendationId: item.id, campaignId: item.campaignId, style: item.recommendationStyle, openedFromHistory: fromHistory });
  }, [saveView]);

  useEffect(() => {
    let live = true;
    let timer;
    const loadResult = async id => {
      const { recommendation: item } = await recommendationApiService.get(id);
      if (!live) return;
      if (!validResult(item)) throw new Error("The saved recommendation response was incomplete. Please retry.");
      let campaign;
      try { ({ campaign } = await campaignService.get(item.campaignId)); }
      catch (failure) { if (failure.status !== 404) throw failure; }
      if (!live) return;
      if (campaign) setCampaigns(current => current.some(c => c.id === campaign.id) ? current.map(c => c.id === campaign.id ? campaign : c) : [...current, campaign]);
      const preferredStyle = view.current.style;
      setResult(item, view.current.openedFromHistory === true);
      if (isStyle(preferredStyle)) {
        setRecommendationStyle(preferredStyle);
        saveView({ style: preferredStyle });
      }
    };
    const recover = async () => {
      if (!isId(view.current.recommendationId) && !isId(view.current.pendingId)) { setRestoring(false); return; }
      setRestoring(true);
      setRestoreError("");
      try {
        if (isId(view.current.recommendationId)) {
          try { await loadResult(view.current.recommendationId); }
          catch (failure) {
            if (failure.status !== 404) throw failure;
            if (live) saveView({ recommendationId: null });
          }
        }
        if (!live) return;
        const pendingId = view.current.pendingId;
        if (!isId(pendingId)) { setRestoring(false); return; }
        setGenerating(true);
        setRestoring(false);
        let missingAttempts = 0;
        const poll = async () => {
          try {
            const status = await recommendationApiService.generationStatus(pendingId);
            if (!live) return;
            if (status.state === "running") { timer = setTimeout(poll, 2000); return; }
            if (status.state === "complete") {
              await loadResult(pendingId);
              if (!live) return;
            } else if (status.state === "failed") setError(status.message || "Generation failed. Please retry.");
            else throw new Error("The generation status response was incomplete.");
            saveView({ pendingId: null });
            setGenerating(false);
          } catch (failure) {
            if (!live) return;
            if (failure.status === 404 && ++missingAttempts <= 3) { timer = setTimeout(poll, 1000); return; }
            if (failure.status === 404) {
              saveView({ pendingId: null });
              setError("The generation request could not be recovered. Try again when ready.");
            } else setRestoreError(failure.message || "Could not recover the generation. Please retry.");
            setGenerating(false);
          }
        };
        await poll();
      } catch (failure) {
        if (live) { setRestoreError(failure.message || "Could not restore the recommendation."); setRestoring(false); setGenerating(false); }
      }
    };
    recover();
    return () => { live = false; clearTimeout(timer); };
  }, [restoreAttempt, saveView, setResult]);

  const selectCampaign = useCallback(campaignId => {
    if (busy.current || generating || reviewing) return;
    generationCounter.current++;
    setSelectedCampaignId(campaignId);
    setRecommendation(null);
    setReviewStatus("pending");
    setOpenedFromHistory(false);
    setError("");
    setNotice("");
    setRestoreError("");
    saveView({ campaignId, recommendationId: null, pendingId: null, openedFromHistory: false });
  }, [generating, reviewing, saveView]);

  const openSavedRecommendation = useCallback((item, campaign) => {
    if (busy.current || generating || reviewing) return false;
    if (campaign) setCampaigns(current => current.some(c => c.id === campaign.id) ? current.map(c => c.id === campaign.id ? campaign : c) : [...current, campaign]);
    else setCampaigns(current => current.filter(c => c.id !== item.campaignId));
    setResult(item, true);
    setAiModel("auto");
    saveView({ aiModel: "auto", pendingId: null });
    setError("");
    setNotice("");
    setRestoreError("");
    return true;
  }, [generating, reviewing, saveView, setResult]);

  const selectAiModel = value => {
    if (busy.current || generating || reviewing || (value !== "auto" && !aiModels.some(m => m.id === value))) return;
    setAiModel(value);
    saveView({ aiModel: value });
  };
  const selectRecommendationStyle = value => {
    if (busy.current || generating || reviewing || !isStyle(value)) return;
    setRecommendationStyle(value);
    saveView({ style: value });
    setNotice("");
  };

  const generate = async () => {
    if (busy.current || generating || reviewing || restoring || restoreError) return false;
    if (!selectedCampaign || !readiness.isReady) {
      setError("Complete the selected campaign before generating recommendations.");
      return false;
    }
    busy.current = true;
    const requestId = draftCreationId();
    const sequence = ++generationCounter.current;
    saveView({ pendingId: requestId, campaignId: selectedCampaign.id, style: recommendationStyle, aiModel });
    setGenerating(true);
    setError("");
    setNotice("");
    let recoverPending = false;
    try {
      const data = await recommendationApiService.generate({ campaign: selectedCampaign, model: "fast", aiModel, recommendationStyle, previousRecommendationId: recommendation?.id, requestId });
      if (!active.current || sequence !== generationCounter.current) return false;
      setResult(data?.recommendation, false);
      saveView({ pendingId: null });
      return true;
    } catch (err) {
      if (!active.current || sequence !== generationCounter.current) return false;
      if (!err.status || [409, 429, 502, 503, 504].includes(err.status)) { recoverPending = true; setRestoreAttempt(value => value + 1); }
      else {
        saveView({ pendingId: null });
        setError(recommendation ? `${err.message} Your current plan is still available.` : err.message || "Recommendations could not be generated.");
      }
      return false;
    } finally {
      busy.current = false;
      if (active.current && sequence === generationCounter.current && !recoverPending) setGenerating(false);
    }
  };

  const review = async (status, operation) => {
    if (busy.current || generating || reviewing || !recommendation?.id || reviewStatus === status) return false;
    busy.current = true;
    setReviewing(true);
    setError("");
    setNotice("");
    try {
      const data = await operation(recommendation.id);
      if (!validResult(data?.recommendation) || (data.recommendation.reviewStatus || data.recommendation.status) !== status) throw new Error("The review response was incomplete. Please retry.");
      if (active.current) {
        setRecommendation(data.recommendation);
        setReviewStatus(status);
        setNotice(status === "approved" ? "Recommendation approved and saved. You can now use it in Data & Enrichment." : "Recommendation draft saved to your account.");
      }
      return true;
    } catch (err) {
      if (active.current) setError(err.message || "The recommendation could not be saved.");
      return false;
    } finally {
      busy.current = false;
      if (active.current) setReviewing(false);
    }
  };

  return {
    campaigns, selectedCampaign, selectedCampaignId, model: "fast", aiModel, aiModels,
    setAiModel: selectAiModel, modelOptionsError, recommendationStyle, recommendation, reviewStatus,
    readiness, campaignsLoading, generating, reviewing, restoring, restoreError, openedFromHistory, error, notice,
    selectCampaign, openSavedRecommendation, selectModel: () => {}, selectRecommendationStyle, generate,
    saveDraft: () => review("draft", recommendationApiService.saveDraft),
    approve: () => review("approved", recommendationApiService.approve),
    refreshCampaigns: loadCampaigns, retryRestore: () => setRestoreAttempt(value => value + 1),
    canGenerate: Boolean(selectedCampaign && readiness.isReady && !generating && !reviewing && !restoring && !restoreError),
  };
}

import { useCallback, useState } from "react";
import { AlertCircle, ArrowLeft, History, Info, Plus, Sparkles } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import Button from "../../../Shared_Components/Button";
import { ROUTES, USER_ROLES } from "../../../constants/routes";
import FormAlert from "../../Auth/components/FormAlert";
import useAuth from "../../Auth/Hooks/useAuth";
import PanelShell from "../../Panel/components/PanelShell";
import { PANEL_CONFIG } from "../../Panel/panelConfig";
import CampaignSelector from "../components/CampaignSelector";
import ModelSelection from "../components/ModelSelection";
import GeminiModelSelect from "../components/GeminiModelSelect";
import RecommendationResults from "../components/RecommendationResults";
import RecommendationHistory from "../components/RecommendationHistory";
import useRecommendationWorkflow from "../Hooks/useRecommendationWorkflow";
import { getRecommendationReadinessMessage } from "../recommendationValidation.js";
import "../../Auth/Auth.css";
import "../../Panel/Panel.css";
import "../AIRecommendations.css";

/** /ai-recommendations — campaign recommendations for authenticated business users. */
export default function AIRecommendationsPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const feature = useRecommendationWorkflow();
  const config = PANEL_CONFIG[USER_ROLES.business];
  const [searchParams, setSearchParams] = useSearchParams();
  const [openedFromHistory, setOpenedFromHistory] = useState(false);
  const showHistory = searchParams.get("view") === "history";

  const openSavedRecommendation = feature.openSavedRecommendation;
  const openHistoryItem = useCallback((item, campaign) => {
    openSavedRecommendation(item, campaign);
    setOpenedFromHistory(true);
    setSearchParams({}, { replace: true });
  }, [openSavedRecommendation, setSearchParams]);

  const resultCampaign = feature.selectedCampaign?.id === feature.recommendation?.campaignId
    ? feature.selectedCampaign
    : null;

  const handleLogout = async () => {
    await logout();
    navigate(ROUTES.home, { replace: true });
  };

  const editCampaignPath = feature.selectedCampaign
    ? ROUTES.campaignEdit.replace(":id", feature.selectedCampaign.id)
    : ROUTES.campaignNew;
  const modelSelector = (
    <GeminiModelSelect models={feature.aiModels} value={feature.aiModel}
      onChange={feature.setAiModel} disabled={feature.generating} />
  );

  return (
    <PanelShell config={config} user={user} onLogout={handleLogout}>
      <div className="air-page">
        <nav className="air-top-nav" aria-label="AI Recommendations navigation">
          <Button variant="outline" size="sm" icon={ArrowLeft} to={ROUTES.campaigns}>Back to campaigns</Button>
          {showHistory ? (
            <Button variant="ghost" size="sm" icon={ArrowLeft} to={ROUTES.aiRecommendations}>
              {feature.recommendation ? "Back to recommendation" : "Back to setup"}
            </Button>
          ) : (
            <Button variant="outline" size="sm" icon={openedFromHistory ? ArrowLeft : History}
              to={{ search: "?view=history" }}>
              {openedFromHistory ? "Back to saved history" : "Saved history"}
            </Button>
          )}
          {!showHistory && feature.recommendation && (
            <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={() => {
              feature.selectCampaign(feature.selectedCampaignId);
              setOpenedFromHistory(false);
              setSearchParams({}, { replace: true });
            }}>Back to setup</Button>
          )}
        </nav>
        {showHistory ? (
          <RecommendationHistory onOpen={openHistoryItem} />
        ) : feature.recommendation ? (
          <RecommendationResults
            campaign={resultCampaign || { id: feature.recommendation.campaignId, name: feature.recommendation.campaignName }}
            campaignAvailable={Boolean(resultCampaign)}
            recommendation={feature.recommendation}
            model={feature.model}
            recommendationStyle={feature.recommendationStyle}
            reviewStatus={feature.reviewStatus}
            generating={feature.generating}
            error={feature.error}
            notice={feature.notice}
            onChangeStyle={feature.selectRecommendationStyle}
            onRegenerate={feature.generate}
            modelSelector={modelSelector}
            onSaveDraft={feature.saveDraft}
            onApprove={feature.approve}
          />
        ) : (
          <>
            <div className="pnl__head air-page__heading">
              <div className="pnl__head-text">
                <span className="pnl__eyebrow">BUSINESS WORKSPACE · AI PLANNING</span>
                <h1>AI Recommendations</h1>
                <p>Choose a campaign and generate a practical go-to-market plan with your selected AI model.</p>
              </div>
              <span className="air-preview-badge"><Sparkles size={14} /> AI-powered planning</span>
            </div>

            {feature.campaigns.length > 0 && <FormAlert message={feature.error} />}

            {feature.campaignsLoading ? (
              <div className="air-loading-list" aria-busy="true" aria-label="Loading campaigns">
                <div className="pnl-card"><span className="prof__skeleton prof__skeleton--title" /><span className="prof__skeleton" /><span className="prof__skeleton prof__skeleton--short" /></div>
                <div className="pnl-card"><span className="prof__skeleton prof__skeleton--title" /><span className="prof__skeleton prof__skeleton--short" /></div>
              </div>
            ) : feature.campaigns.length === 0 && feature.error ? (
              <section className="pnl-card air-empty-state">
                <span className="air-empty-state__icon"><AlertCircle size={23} /></span>
                <h2>Campaigns could not be loaded</h2>
                <p>Check your connection and try loading your campaigns again.</p>
                <Button variant="outline" size="md" onClick={feature.refreshCampaigns}>Try again</Button>
              </section>
            ) : feature.campaigns.length === 0 ? (
              <section className="pnl-card air-empty-state">
                <span className="air-empty-state__icon"><Sparkles size={23} /></span>
                <h2>Create a campaign first</h2>
                <p>AI Recommendations uses your saved campaign details to suggest an audience, channel mix, budget and campaign plan.</p>
                <Button variant="accent" size="md" icon={Plus} to={ROUTES.campaignNew}>Create campaign</Button>
              </section>
            ) : (
              <div className="air-builder">
                <CampaignSelector
                  campaigns={feature.campaigns}
                  campaign={feature.selectedCampaign}
                  onChange={feature.selectCampaign}
                />

                <ModelSelection
                  value={feature.model}
                  onChange={feature.selectModel}
                  styleValue={feature.recommendationStyle}
                  onStyleChange={feature.selectRecommendationStyle}
                  modelSelector={modelSelector}
                  modelOptionsError={feature.modelOptionsError}
                />

                {feature.selectedCampaign && !feature.readiness.isReady && (
                  <div className="air-validation-note" role="alert">
                    <AlertCircle size={18} />
                    <div>
                      <strong>Campaign details need attention</strong>
                      <p>{getRecommendationReadinessMessage(feature.readiness)}</p>
                    </div>
                    <Button variant="outline" size="sm" to={editCampaignPath}>Complete campaign</Button>
                  </div>
                )}

                <div className="air-info-note">
                  <Info size={16} />
                  <p>Recommendations are estimates, not guarantees. The selected AI provider may consume API credits. Review the suggested plan and validate it with real account data before acting.</p>
                </div>

                <div className="air-builder__actions">
                  <Button
                    variant="accent"
                    size="md"
                    icon={Sparkles}
                    loading={feature.generating}
                    disabled={!feature.canGenerate}
                    onClick={feature.generate}
                  >
                    Generate recommendations
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </PanelShell>
  );
}

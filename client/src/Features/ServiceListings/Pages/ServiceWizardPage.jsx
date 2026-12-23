import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import Button from "../../../Shared_Components/Button";
import { ROUTES, USER_ROLES } from "../../../constants/routes";
import FormAlert from "../../Auth/components/FormAlert";
import useAuth from "../../Auth/Hooks/useAuth";
import WizardSteps from "../../Campaigns/components/WizardSteps";
import PanelShell from "../../Panel/components/PanelShell";
import { PANEL_CONFIG } from "../../Panel/panelConfig";
import StepDetails from "../components/StepDetails";
import StepOffer from "../components/StepOffer";
import StepReview from "../components/StepReview";
import useServiceWizard from "../Hooks/useServiceWizard";
import { SERVICE_LIMITS, STEPS } from "../serviceListingConfig";
import "../../Auth/Auth.css";
import "../../Panel/Panel.css";
import "../../Campaigns/Campaigns.css"; // shared cmp-* styles (cards, wizard, pills)
import "../ServiceListings.css";

const CampaignLocationPicker = lazy(() => import("../../Campaigns/components/CampaignLocationPicker"));

/**
 * /services/new and /services/:id/edit — the 3-step setup wizard.
 * This page only lays things out; the logic is in useServiceWizard and serviceListingForm.js.
 */
export default function ServiceWizardPage() {
  const { id } = useParams(); // undefined on /services/new
  const { user } = useAuth();
  return <ServiceWizard key={`${user?.id || user?._id}:${id || 'new'}`} id={id} />;
}

function ServiceWizard({ id }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const fromDashboard = useLocation().state?.fromDashboard === true;
  const wizard = useServiceWizard(id);
  const config = PANEL_CONFIG[USER_ROLES.serviceProvider];
  const [locationPickerOpen, setLocationPickerOpen] = useState(false);
  const locationButtonRef = useRef(null);
  const headingRef = useRef(null);
  const restoreLocationFocus = useRef(false);

  useEffect(() => {
    if (locationPickerOpen || !restoreLocationFocus.current) return;
    restoreLocationFocus.current = false;
    const button = locationButtonRef.current;
    (button && !button.disabled ? button : headingRef.current)?.focus();
  }, [locationPickerOpen]);

  const closeLocationPicker = () => {
    restoreLocationFocus.current = true;
    setLocationPickerOpen(false);
  };

  const handleLogout = async () => {
    await wizard.flushDraft(); // best effort: local cache remains if offline
    await logout();
    navigate(ROUTES.home, { replace: true });
  };

  const { step, stepIndex, isLastStep, saving } = wizard;
  const nextStepLabel = STEPS[stepIndex + 1]?.label;

  // Enter key / primary button: next step, or finish on the Review step.
  const handleSubmit = (event) => {
    event.preventDefault();
    if (isLastStep) wizard.save("active");
    else wizard.goNext();
  };

  const renderStep = () => {
    switch (step.id) {
      case "offer":
        return <StepOffer form={wizard} />;
      case "details":
        return (
          <StepDetails
            form={wizard}
            openLocationPicker={() => setLocationPickerOpen(true)}
            locationButtonRef={locationButtonRef}
          />
        );
      default:
        return <StepReview form={wizard} />;
    }
  };

  return (
    <PanelShell config={config} user={user} onLogout={handleLogout}>
      {locationPickerOpen && (
        <Suspense fallback={
          <div>
            <Button type="button" variant="ghost" size="sm" onClick={closeLocationPicker}>
              Back to service setup
            </Button>
            <p role="status">Loading map…</p>
          </div>
        }>
          <CampaignLocationPicker
            locations={wizard.values.locations}
            limits={SERVICE_LIMITS}
            backLabel="Back to service setup"
            onBack={closeLocationPicker}
            onAdd={(location) => {
              wizard.setValue("locations", [...wizard.values.locations, location]);
              closeLocationPicker();
            }}
          />
        </Suspense>
      )}
      <div className="cmp-wizard svc-wizard" hidden={locationPickerOpen}>
        {(!id || fromDashboard) && <Button type="button" variant="ghost" size="sm" icon={ArrowLeft}
          className="cmp-dashboard-back" onClick={() => wizard.loadError ? navigate(ROUTES.dashboard) : wizard.leave(ROUTES.dashboard)}
          disabled={saving || wizard.loading}>
          Back to Dashboard
        </Button>}
        {wizard.loading ? (
          <section className="pnl-card" aria-busy="true" aria-label="Loading service">
            <span className="prof__skeleton prof__skeleton--title" />
            <span className="prof__skeleton" />
            <span className="prof__skeleton prof__skeleton--short" />
          </section>
        ) : wizard.loadError ? (
          <>
            <FormAlert message={wizard.loadError} />
            <div>
              <Button variant="outline" size="sm" onClick={wizard.retryLoad}>Retry</Button>
              <Button variant="outline" size="sm" to={ROUTES.services}>
                Back to my services
              </Button>
            </div>
          </>
        ) : (
          <>
            <WizardSteps steps={STEPS} current={stepIndex} onSelect={wizard.goTo} />

            <div className="pnl__head-text">
              <h1 className="cmp-wizard__title" ref={headingRef} tabIndex={-1}>{step.title}</h1>
              <p className="cmp-wizard__intro">{step.intro}</p>
            </div>

            <form className="pnl-card cmp-form" onSubmit={handleSubmit} noValidate>
              <FormAlert message={wizard.formError} />

              {renderStep()}

              <div className="cmp-actions">
                {stepIndex === 0 ? (
                  <Button type="button" variant="ghost" size="sm" onClick={() => wizard.leave()} disabled={saving}>
                    Back to services
                  </Button>
                ) : (
                  <Button type="button" variant="ghost" size="sm" onClick={wizard.goBack} disabled={saving}>
                    Back
                  </Button>
                )}

                <div className="cmp-actions__right">
                  {wizard.canSaveDraft && (
                    <Button type="button" variant="light" size="sm" onClick={() => wizard.save("draft")} disabled={saving}>
                      Save as draft
                    </Button>
                  )}
                  <Button type="submit" variant="accent" size="sm" loading={saving}>
                    {isLastStep ? wizard.finishLabel : `Next: ${nextStepLabel}`}
                  </Button>
                </div>
              </div>
            </form>
          </>
        )}
      </div>
    </PanelShell>
  );
}

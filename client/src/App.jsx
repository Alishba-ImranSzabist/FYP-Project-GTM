import BusinessPromotionalContentPage from "./Features/PromotionalContent/Pages/BusinessPromotionalContentPage";
import ServicePromotionalContentPage from "./Features/ServicePromotionalContent/Pages/ServicePromotionalContentPage";
import AdminPromotionalContentPage from "./Features/AdminPromotionalContent/Pages/AdminPromotionalContentPage";
import AdminLeadQualificationPage from "./Features/AdminLeadQualification/Pages/AdminLeadQualificationPage";
import ServiceLeadQualificationPage from "./Features/ServiceLeadQualification/Pages/ServiceLeadQualificationPage";
import MatchedLeadsPage from "./Features/MatchedLeads/Pages/MatchedLeadsPage";
import { useEffect } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import SignupSuccessPage from "./Features/Panel/Pages/SignupSuccessPage";
import ProfilePage from "./Features/Panel/Pages/ProfilePage";
import ProfileSetupPage from "./Features/Panel/Pages/ProfileSetupPage";
import ProtectedRoute from "./Features/Auth/components/ProtectedRoute";
import LeadQualificationPage from "./Features/LeadQualification/Pages/LeadQualificationPage";
import LeadPipelinePage from "./Features/LeadPipeline/Pages/LeadPipelinePage";
import DashboardPage from "./Features/Dashboard/Pages/DashboardPage";
import CampaignsPage from "./Features/Campaigns/Pages/CampaignsPage";
import CampaignWizardPage from "./Features/Campaigns/Pages/CampaignWizardPage";
import DataEnrichmentPage from "./Features/DataEnrichment/Pages/DataEnrichmentPage";
import ApifyScraperSettingsPage from "./Features/DataEnrichment/Pages/ApifyScraperSettingsPage";
import AIRecommendationsPage from "./Features/AIRecommendations/Pages/AIRecommendationsPage";
import AIModelManagementPage from "./Features/AIModelManagement/Pages/AIModelManagementPage";
import AIProviderConfigurationPage from "./Features/AIModelManagement/Pages/AIProviderConfigurationPage";
import AIPromptConfigurationPage from "./Features/AIModelManagement/Pages/AIPromptConfigurationPage";
import AIRecommendationConfigurationPage from "./Features/AIModelManagement/Pages/AIRecommendationConfigurationPage";
import AIUsageLogsPage from "./Features/AIModelManagement/Pages/AIUsageLogsPage";
import OpportunitiesPage from "./Features/Opportunities/Pages/OpportunitiesPage";
import OpportunityApifySettingsPage from "./Features/Opportunities/Pages/OpportunityApifySettingsPage";
import ServicesPage from "./Features/ServiceListings/Pages/ServicesPage";
import ServiceWizardPage from "./Features/ServiceListings/Pages/ServiceWizardPage";
import { ROUTES, USER_ROLES } from "./constants/routes";
import HomePage from "./Features/Home/Pages/HomePage";
import LoginPage from "./Features/Auth/Pages/LoginPage";
import VerifyLoginPage from "./Features/Auth/Pages/VerifyLoginPage";
import SignupPage from "./Features/Auth/Pages/SignupPage";
import VerifyEmailPage from "./Features/Auth/Pages/VerifyEmailPage";
import ForgotPasswordPage from "./Features/Auth/Pages/ForgotPasswordPage";
import ResetPasswordPage from "./Features/Auth/Pages/ResetPasswordPage";

function ScrollToTop() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (!hash) window.scrollTo({ top: 0, behavior: "instant" });
  }, [pathname, hash]);
  return null;
}

/** Wraps a page so only logged-in users (optionally only the listed roles) can open it. */
const guard = (page, roles) => <ProtectedRoute roles={roles}>{page}</ProtectedRoute>;

const { business, serviceProvider, admin } = USER_ROLES;

export default function App() {
  return (
    <>
      <ScrollToTop />
      <Routes>
        {/* Public */}
        <Route path={ROUTES.home} element={<HomePage />} />
        <Route path={ROUTES.login} element={<LoginPage />} />
        <Route path={ROUTES.verifyLogin} element={<VerifyLoginPage />} />
        <Route path={ROUTES.signup} element={<SignupPage />} />
        <Route path={ROUTES.forgotPassword} element={<ForgotPasswordPage />} />
        <Route path={ROUTES.resetPassword} element={<ResetPasswordPage />} />
        <Route path={ROUTES.welcome} element={<SignupSuccessPage />} />

        {/* Logged in (any role) */}
        <Route
          path={ROUTES.verifyEmail}
          element={
            <ProtectedRoute allowUnverified>
              <VerifyEmailPage />
            </ProtectedRoute>
          }
        />
        <Route path={ROUTES.profile} element={guard(<ProfilePage />)} />
        <Route path={ROUTES.dashboard} element={guard(<DashboardPage />)} />
        <Route path={ROUTES.dataEnrichment} element={guard(<DataEnrichmentPage />, [business])} />
        <Route path={ROUTES.apifyScrapers} element={guard(<ApifyScraperSettingsPage />, [business])} />
        <Route path={ROUTES.profileSetup} element={guard(<ProfileSetupPage />, [business, serviceProvider])} />

        <Route path={ROUTES.adminLeadQualification} element={guard(<AdminLeadQualificationPage />, [admin])} />
        {/* Admin only: AI model management */}
        <Route path={ROUTES.aiModelManagement} element={guard(<AIModelManagementPage />, [admin])} />
        <Route path={ROUTES.aiProviderConfiguration} element={guard(<AIProviderConfigurationPage />, [admin])} />
        <Route path={ROUTES.aiModelConfiguration} element={guard(<Navigate to={ROUTES.aiProviderConfiguration} replace />, [admin])} />
        <Route path={ROUTES.aiPromptConfiguration} element={guard(<AIPromptConfigurationPage />, [admin])} />
        <Route path={ROUTES.aiRecommendationConfiguration} element={guard(<AIRecommendationConfigurationPage />, [admin])} />
        <Route path={ROUTES.aiUsageLogs} element={guard(<AIUsageLogsPage />, [admin])} />

        <Route path={ROUTES.leadQualification} element={guard(<LeadQualificationPage />, [business])} />
        <Route path={ROUTES.leadPipeline} element={guard(<LeadPipelinePage />, [business])} />
        {/* Business only: campaigns */}
        <Route path={ROUTES.campaigns} element={guard(<CampaignsPage />, [business])} />
        <Route path={ROUTES.campaignNew} element={guard(<CampaignWizardPage />, [business])} />
        <Route path={ROUTES.campaignEdit} element={guard(<CampaignWizardPage />, [business])} />
        <Route path={ROUTES.aiRecommendations} element={guard(<AIRecommendationsPage />, [business])} />

        {/* Service provider only: services */}
        <Route path={ROUTES.serviceLeadQualification} element={guard(<ServiceLeadQualificationPage />, [serviceProvider])} />
        <Route path={ROUTES.matchedLeads} element={guard(<MatchedLeadsPage />, [serviceProvider])} />
        <Route path={ROUTES.services} element={guard(<ServicesPage />, [serviceProvider])} />
        <Route path={ROUTES.opportunities} element={guard(<OpportunitiesPage />, [serviceProvider])} />
        <Route path={ROUTES.opportunityApifyScrapers} element={guard(<OpportunityApifySettingsPage />, [serviceProvider])} />
        <Route path={ROUTES.serviceNew} element={guard(<ServiceWizardPage />, [serviceProvider])} />
        <Route path={ROUTES.serviceEdit} element={guard(<ServiceWizardPage />, [serviceProvider])} />

        <Route path={ROUTES.promotionalContent} element={guard(<BusinessPromotionalContentPage />, [business])} />
        <Route path={ROUTES.servicePromotionalContent} element={guard(<ServicePromotionalContentPage />, [serviceProvider])} />
        <Route path={ROUTES.adminPromotionalContent} element={guard(<AdminPromotionalContentPage />, [admin])} />
        <Route path="*" element={<Navigate to={ROUTES.home} replace />} />
      </Routes>
    </>
  );
}


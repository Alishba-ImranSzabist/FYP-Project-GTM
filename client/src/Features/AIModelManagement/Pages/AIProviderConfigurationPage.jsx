import AIModelManagementLayout from "../components/AIModelManagementLayout";
import ConfigPageHeader from "../components/ConfigPageHeader";
import ActiveModelSettings from "./AIModelConfigurationPage";

export default function AIProviderConfigurationPage() {
  return (
    <AIModelManagementLayout>
      <ConfigPageHeader
        title="AI Provider Configuration"
        description="Gemini and Qwen use the API credentials and model settings configured on the server."
      />
      <ActiveModelSettings />
    </AIModelManagementLayout>
  );
}

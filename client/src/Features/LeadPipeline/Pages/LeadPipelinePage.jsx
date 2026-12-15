import { GitBranch } from 'lucide-react';
import { ROUTES } from '../../../constants/routes';
import { PANEL_CONFIG } from '../../Panel/panelConfig';
import { ContactCells } from '../../LeadQualification/components/LeadTable';
import { PipelinePage } from '../../MatchedLeads/Pages/MatchedLeadsPage';
import { businessPipelineApi } from '../../MatchedLeads/Services/matchedLeadsService';
import { previousPipelineStages } from '../Services/leadPipelineService';

const config = {
  api: businessPipelineApi,
  title: 'Lead Pipeline',
  historyTitle: 'Lead Pipeline History',
  contextLabel: 'Campaign',
  contextParam: 'campaignId',
  leadLabel: 'Business Lead',
  qualificationPath: ROUTES.leadQualification,
  panel: PANEL_CONFIG.business,
  icon: GitBranch,
  ContactCells,
  previousStages: previousPipelineStages,
  emptyContexts: 'Create a campaign to get started.',
};

export default function LeadPipelinePage() {
  return <PipelinePage config={config}/>;
}

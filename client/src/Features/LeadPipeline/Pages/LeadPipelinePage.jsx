import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, GitBranch } from 'lucide-react';
import useAuth from '../../Auth/Hooks/useAuth';
import PanelShell from '../../Panel/components/PanelShell';
import { PANEL_CONFIG } from '../../Panel/panelConfig';
import { ROUTES } from '../../../constants/routes';
import useLeadPipeline from '../Hooks/useLeadPipeline';
import PipelineStats from '../components/PipelineStats';
import PipelineFilters from '../components/PipelineFilters';
import PipelineTable from '../components/PipelineTable';
import '../../LeadQualification/LeadQualification.css';
import '../../AIRecommendations/AIRecommendations.css';
import '../LeadPipeline.css';
export default function LeadPipelinePage() {
  const {user, logout} = useAuth();
  const navigate = useNavigate();
  const pipeline = useLeadPipeline(user);
  return <PanelShell config={PANEL_CONFIG.business} user={user} compactHeader onLogout={async () => {await logout(); navigate(ROUTES.home, {replace:true});}}><div className="lq-page lp-page"><Link onClick={e=>{if(pipeline.dirty&&!window.confirm('Leave without saving stage changes?'))e.preventDefault();}} className="lq-back" to={ROUTES.leadQualification}><ArrowLeft size={16}/> Back to Lead Qualification</Link><h1><GitBranch size={26}/> Lead Pipeline</h1><p>Track approved qualified leads and campaign progress. Changes are stored on this browser.</p>{pipeline.error && <p role="alert">{pipeline.error}</p>}{pipeline.notice && <p role="status">{pipeline.notice}</p>}<div className="lq-row"><span>Frontend demo data is optional.</span><button type="button" className="lq-btn" disabled={pipeline.dirty} onClick={pipeline.loadDemo}>Load demo leads</button></div><PipelineStats leads={pipeline.leads} filter={pipeline.filter} onFilter={pipeline.setFilter}/><section className="lq-card"><PipelineFilters count={pipeline.leads.length} query={pipeline.query} onQuery={pipeline.setQuery} filter={pipeline.filter} onFilter={pipeline.setFilter} dirty={pipeline.dirty} onSave={pipeline.save} onDiscard={pipeline.discard}/>{pipeline.dirty && <p role="status">Unsaved stage changes. Save before leaving this page.</p>}<PipelineTable leads={pipeline.visible} edits={pipeline.edits} onStageChange={pipeline.changeStage}/></section></div></PanelShell>;
}

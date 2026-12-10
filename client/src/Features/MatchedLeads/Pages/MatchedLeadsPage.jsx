import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Users } from 'lucide-react';
import useAuth from '../../Auth/Hooks/useAuth';
import PanelShell from '../../Panel/components/PanelShell';
import { PANEL_CONFIG } from '../../Panel/panelConfig';
import { ROUTES } from '../../../constants/routes';
import useMatchedLeads from '../Hooks/useMatchedLeads';
import MatchedLeadsStats from '../components/MatchedLeadsStats';
import MatchedLeadsFilters from '../components/MatchedLeadsFilters';
import MatchedLeadsTable from '../components/MatchedLeadsTable';
import '../../ServiceLeadQualification/ServiceLeadQualification.css';
import '../../AIRecommendations/AIRecommendations.css';
import '../MatchedLeads.css';
export default function MatchedLeadsPage() {
  const {user, logout} = useAuth();
  const navigate = useNavigate();
  const pipeline = useMatchedLeads(user);
  return <PanelShell config={PANEL_CONFIG.service_provider} user={user} compactHeader onLogout={async () => {await logout(); navigate(ROUTES.home, {replace:true});}}><div className="slq-page ml-page"><Link onClick={e=>{if(pipeline.dirty&&!window.confirm('Leave without saving stage changes?'))e.preventDefault();}} className="slq-back" to={ROUTES.serviceLeadQualification}><ArrowLeft size={16}/> Back to Lead Qualification</Link><h1><Users size={26}/> Matched Leads</h1><p>Track approved qualified leads and service progress. Changes are stored on this browser.</p>{pipeline.error && <p role="alert">{pipeline.error}</p>}{pipeline.notice && <p role="status">{pipeline.notice}</p>}<div className="slq-row"><span>Frontend demo data is optional.</span><button type="button" className="slq-btn" disabled={pipeline.dirty} onClick={pipeline.loadDemo}>Load demo leads</button></div><MatchedLeadsStats leads={pipeline.leads} filter={pipeline.filter} onFilter={pipeline.setFilter}/><section className="slq-card"><MatchedLeadsFilters count={pipeline.leads.length} query={pipeline.query} onQuery={pipeline.setQuery} filter={pipeline.filter} onFilter={pipeline.setFilter} dirty={pipeline.dirty} onSave={pipeline.save} onDiscard={pipeline.discard}/>{pipeline.dirty && <p role="status">Unsaved stage changes. Save before leaving this page.</p>}<MatchedLeadsTable leads={pipeline.visible} edits={pipeline.edits} onStageChange={pipeline.changeStage}/></section></div></PanelShell>;
}

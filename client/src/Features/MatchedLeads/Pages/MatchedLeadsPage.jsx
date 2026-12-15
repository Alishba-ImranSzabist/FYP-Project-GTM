import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, History, Users } from 'lucide-react';
import useAuth from '../../Auth/Hooks/useAuth';
import PanelShell from '../../Panel/components/PanelShell';
import { PANEL_CONFIG } from '../../Panel/panelConfig';
import { ROUTES } from '../../../constants/routes';
import useConfirmation from '../../../Shared_Components/useConfirmation';
import RecommendationPicker from '../../AIRecommendations/components/RecommendationPicker';
import useMatchedLeads from '../Hooks/useMatchedLeads';
import { matchedLeadsApi } from '../Services/matchedLeadsService';
import { ContactCells as ServiceContactCells } from '../../ServiceLeadQualification/components/ServiceLeadTable';
import MatchedLeadsStats from '../components/MatchedLeadsStats';
import MatchedLeadsFilters from '../components/MatchedLeadsFilters';
import MatchedLeadsTable from '../components/MatchedLeadsTable';
import '../../ServiceLeadQualification/ServiceLeadQualification.css';
import '../../AIRecommendations/AIRecommendations.css';
import '../MatchedLeads.css';
const serviceConfig = {
  api: matchedLeadsApi,
  title: 'Matched Leads',
  historyTitle: 'Matched Leads History',
  contextLabel: 'Service',
  contextParam: 'serviceId',
  leadLabel: 'Opportunity',
  qualificationPath: ROUTES.serviceLeadQualification,
  panel: PANEL_CONFIG.service_provider,
  icon: Users,
  ContactCells: ServiceContactCells,
  emptyContexts: 'Add a service in Service Setup to get started.',
};

export default function MatchedLeadsPage() {
  return <PipelinePage config={serviceConfig}/>;
}

export function PipelinePage({ config }) {
  const {user, logout} = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { title, historyTitle, contextLabel, contextParam, leadLabel, qualificationPath, panel, icon: Icon, ContactCells,
    emptyContexts, previousStages } = config;
  const contextName = contextLabel.toLowerCase();
  const pipeline = useMatchedLeads(params.get(contextParam) || '', {
    api: config.api, title, historyTitle, previousStages: previousStages && ((leads, contextId) => previousStages(user, leads, contextId)),
  });
  const { confirm, confirmation } = useConfirmation();
  const orderedContexts = pipeline.contexts.toSorted((left, right) =>
    Number(right.approvedCount > 0) - Number(left.approvedCount > 0));

  function selectContext(id) {
    if (pipeline.saving || id === (pipeline.context?.id || '')) return;
    const switchContext = () => setParams(id ? { [contextParam]: id } : {});
    if (pipeline.dirty) {
      confirm({ title: `Switch ${contextName}?`, message: 'Unsaved stage changes will be discarded.', action: `Switch ${contextName}` }, switchContext);
    } else switchContext();
  }

  return <PanelShell config={panel} user={user} compactHeader onLogout={async () => {await logout(); navigate(ROUTES.home, {replace:true});}}>
    <div className="slq-page ml-page">
      <Link className="slq-back" to={qualificationPath} onClick={event => {
        if (!pipeline.dirty) return;
        event.preventDefault();
        confirm({ title: `Leave ${title}?`, message: 'Unsaved stage changes will be discarded.', action: 'Leave page' },
          () => navigate(qualificationPath));
      }}><ArrowLeft size={16}/> Back to Lead Qualification</Link>
      <h1><Icon size={26}/> {title}</h1>
      <p>Choose a {contextName}, then select approved leads to save or discard.</p>
      <section className="slq-card slq-row ml-service-picker" data-context={contextParam}>
        <RecommendationPicker label={`Select ${contextName}`} value={pipeline.context?.id || ''} insetScrollbar
          options={[{ value: '', label: `Choose a ${contextName}` }, ...orderedContexts.map(context => ({
            value: context.id, label: `${context.name} (${context.approvedCount} approved)`,
          }))]} disabled={Boolean(pipeline.saving) || !pipeline.contexts.length} onChange={selectContext}/>
        <button type="button" className="slq-btn" disabled={!pipeline.context || Boolean(pipeline.saving)}
          onClick={() => pipeline.changeView(!pipeline.viewHistory)}>
          <History size={16}/> {pipeline.viewHistory ? 'Back to approved leads' : historyTitle}
        </button>
      </section>
      {pipeline.error && <div className="slq-notice slq-row"><span role="alert">{pipeline.error}</span>
        <button type="button" className="slq-btn" disabled={Boolean(pipeline.saving)} onClick={pipeline.reload}>Reload</button></div>}
      {pipeline.notice && <p role="status">{pipeline.notice}</p>}
      <MatchedLeadsStats leads={pipeline.savedLeads} edits={pipeline.edits} filter={pipeline.filter} onFilter={pipeline.setFilter}/>
      <section className="slq-card" aria-busy={pipeline.loading}>
        <MatchedLeadsFilters count={(pipeline.viewHistory ? pipeline.historyLeads : pipeline.activeLeads).length}
          title={pipeline.viewHistory ? historyTitle : 'Approved leads'} query={pipeline.query} onQuery={pipeline.setQuery}
          filter={pipeline.filter} onFilter={pipeline.setFilter} canSave={pipeline.canSave} canDiscard={pipeline.selected.length > 0}
          busy={pipeline.loading || Boolean(pipeline.saving)} saving={pipeline.saving}
          onSave={pipeline.save} onDiscard={pipeline.discard}/>
        {pipeline.dirty && <div className="slq-row"><p role="status">Unsaved stage changes.</p>
          <button type="button" className="slq-btn" disabled={Boolean(pipeline.saving)} onClick={pipeline.resetStageChanges}>Reset stage changes</button>
        </div>}
        <MatchedLeadsTable leads={pipeline.visible} edits={pipeline.edits} onStageChange={pipeline.changeStage}
          contextName={pipeline.context?.name} contextLabel={contextLabel} leadLabel={leadLabel} ContactCells={ContactCells}
          disabled={pipeline.loading || Boolean(pipeline.saving)}
          selectable={pipeline.selectable} selected={pipeline.selected} onSelect={pipeline.selectLeads}/>
        {pipeline.loading && <p role="status">Loading matched leads…</p>}
        {!pipeline.loading && !pipeline.error && (pipeline.context ? !pipeline.visible.length &&
          <p className="slq-empty">{pipeline.viewHistory ? 'No saved or discarded leads match this view.' : 'No approved leads match this view.'}</p> : !pipeline.contexts.length &&
          <p className="slq-empty">{emptyContexts}</p>)}
      </section>
      {confirmation}
    </div>
  </PanelShell>;
}

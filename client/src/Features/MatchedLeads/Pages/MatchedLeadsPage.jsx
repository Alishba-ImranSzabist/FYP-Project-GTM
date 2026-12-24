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
  const contextId = params.get(config.contextParam) || '';
  const viewKey = `gtm:pipeline:${user?.id || user?._id}:${config.contextParam}:${contextId}`;
  return <PanelShell config={config.panel} user={user} compactHeader onLogout={async () => {await logout(); navigate(ROUTES.home, {replace:true});}}>
    <PipelineWorkspace key={viewKey} config={config} user={user} contextId={contextId} viewKey={viewKey}
      onSelectContext={id => setParams(id ? { [config.contextParam]: id } : {})}/>
  </PanelShell>;
}

function PipelineWorkspace({ config, user, contextId, viewKey, onSelectContext }) {
  const navigate = useNavigate();
  const { title, historyTitle, contextLabel, contextParam, leadLabel, qualificationPath, icon: Icon, ContactCells,
    emptyContexts, previousStages } = config;
  const contextName = contextLabel.toLowerCase();
  const pipeline = useMatchedLeads(contextId, {
    api: config.api, title, historyTitle, viewKey, previousStages: previousStages && ((leads, id) => previousStages(user, leads, id)),
  });
  const { confirm, confirmation } = useConfirmation();
  const orderedContexts = pipeline.contexts.toSorted((left, right) =>
    Number(right.approvedCount > 0) - Number(left.approvedCount > 0));

  function selectContext(id) {
    if (pipeline.saving || id === contextId) return;
    if (pipeline.dirty) {
      confirm({ title: `Switch ${contextName}?`, message: 'Unsaved stage changes will be discarded.', action: `Switch ${contextName}` }, () => {
        pipeline.discardStageDraft();
        onSelectContext(id);
      });
    } else onSelectContext(id);
  }

  return <div className="slq-page ml-page">
      <Link className="slq-back" to={qualificationPath} onClick={event => {
        if (!pipeline.dirty) return;
        event.preventDefault();
        confirm({ title: `Leave ${title}?`, message: 'Unsaved stage changes will be discarded.', action: 'Leave page' }, () => {
          pipeline.discardStageDraft();
          navigate(qualificationPath);
        });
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
        {!pipeline.loading && !pipeline.error && pipeline.contexts.length > 0 && !pipeline.context &&
          <p className="slq-empty">{contextId ? `This ${contextName} is no longer available. Choose another ${contextName}.` : `Choose a ${contextName} to see its approved leads.`}</p>}
      </section>
      {confirmation}
  </div>;
}

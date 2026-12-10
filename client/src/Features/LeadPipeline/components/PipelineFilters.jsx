import '../LeadPipeline.css';
import { Save, Search } from 'lucide-react';
import RecommendationPicker from '../../AIRecommendations/components/RecommendationPicker';
import { STAGES } from '../Services/leadPipelineService';
export default function PipelineFilters({count, query, onQuery, filter, onFilter, dirty, onSave, onDiscard}) {
  return <div className="lp-toolbar"><h2>Approved leads ({count})</h2><label className="lp-search"><Search size={18} aria-hidden="true"/><input aria-label="Search pipeline" placeholder="Search leads or campaigns..." value={query} onChange={event => onQuery(event.target.value)}/></label><div className="lp-filter"><RecommendationPicker label="Stage" value={filter} options={['All', ...STAGES].map(value=>({value,label:value}))} onChange={onFilter}/></div><div className="lp-actions"><button type="button" className="lq-btn" disabled={!dirty} onClick={onDiscard}>Discard</button><button type="button" className="lq-btn lq-primary" disabled={!dirty} onClick={onSave}><Save size={16}/> Save changes</button></div></div>;
}

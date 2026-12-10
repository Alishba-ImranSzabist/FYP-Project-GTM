import '../MatchedLeads.css';
import { Save, Search } from 'lucide-react';
import RecommendationPicker from '../../AIRecommendations/components/RecommendationPicker';
import { STAGES } from '../Services/matchedLeadsService';
export default function MatchedLeadsFilters({count, query, onQuery, filter, onFilter, dirty, onSave, onDiscard}) {
  return <div className="ml-toolbar"><h2>Approved leads ({count})</h2><label className="ml-search"><Search size={18} aria-hidden="true"/><input aria-label="Search pipeline" placeholder="Search leads or services..." value={query} onChange={event => onQuery(event.target.value)}/></label><div className="ml-filter"><RecommendationPicker label="Stage" value={filter} options={['All', ...STAGES].map(value=>({value,label:value}))} onChange={onFilter}/></div><div className="ml-actions"><button type="button" className="slq-btn" disabled={!dirty} onClick={onDiscard}>Discard</button><button type="button" className="slq-btn slq-primary" disabled={!dirty} onClick={onSave}><Save size={16}/> Save changes</button></div></div>;
}

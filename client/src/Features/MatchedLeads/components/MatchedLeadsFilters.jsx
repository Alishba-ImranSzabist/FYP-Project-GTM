import '../MatchedLeads.css';
import { Save, Search } from 'lucide-react';
import RecommendationPicker from '../../AIRecommendations/components/RecommendationPicker';
import { STAGES } from '../Services/matchedLeadsService';

export default function MatchedLeadsFilters({ count, title, query, onQuery, filter, onFilter, canSave, canDiscard, busy, saving, onSave, onDiscard }) {
  return <div className="ml-toolbar">
    <h2>{title} ({count})</h2>
    <label className="ml-search">
      <Search size={18} aria-hidden="true"/>
      <input aria-label="Search leads" placeholder="Search leads..." value={query} onChange={event => onQuery(event.target.value)}/>
    </label>
    <div className="ml-filter">
      <RecommendationPicker label="Stage" value={filter} options={['All', ...STAGES].map(value => ({ value, label: value }))} onChange={onFilter}/>
    </div>
    <div className="ml-actions">
      <button type="button" className="slq-btn" disabled={!canDiscard || busy} onClick={onDiscard}>{saving === 'Discarded' ? 'Discarding...' : 'Discard'}</button>
      <button type="button" className="slq-btn slq-primary" disabled={!canSave || busy} onClick={onSave}>
        <Save size={16}/> {saving === 'Saved' ? 'Saving...' : 'Save changes'}
      </button>
    </div>
  </div>;
}

import { STAGES, effectiveStage } from '../Services/matchedLeadsService';
export default function MatchedLeadsStats({leads, filter, onFilter}) {
  return <div className="slq-stats ml-stats">{STAGES.map(stage => <button type="button" className="slq-card" key={stage} aria-pressed={filter === stage} onClick={() => onFilter(filter === stage ? 'All' : stage)}>{stage}<h2>{leads.filter(lead => effectiveStage(lead, {}) === stage).length}</h2></button>)}</div>;
}

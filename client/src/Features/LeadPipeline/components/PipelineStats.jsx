import { STAGES, effectiveStage } from '../Services/leadPipelineService';
export default function PipelineStats({leads, filter, onFilter}) {
  return <div className="lq-stats lp-stats">{STAGES.map(stage => <button type="button" className="lq-card" key={stage} aria-pressed={filter === stage} onClick={() => onFilter(filter === stage ? 'All' : stage)}>{stage}<h2>{leads.filter(lead => effectiveStage(lead, {}) === stage).length}</h2></button>)}</div>;
}

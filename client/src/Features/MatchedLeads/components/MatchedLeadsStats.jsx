import { CheckCircle2, Send, MessageSquare, Trophy, XCircle } from 'lucide-react';
import { STAGES, effectiveStage, stageDescriptions } from '../Services/matchedLeadsService';

const icons = { Qualified: CheckCircle2, Contacted: Send, Responded: MessageSquare, Converted: Trophy, Lost: XCircle };

export default function MatchedLeadsStats({ leads, edits, filter, onFilter }) {
  return <div className="slq-stats ml-stats">{STAGES.map(stage => {
    const Icon = icons[stage];
    return <button type="button" className="slq-card" key={stage} aria-pressed={filter === stage}
      onClick={() => onFilter(filter === stage ? 'All' : stage)}>
      <span className="ml-stage-title"><Icon size={18} aria-hidden="true"/>{stage}</span>
      <strong>{leads.filter(lead => effectiveStage(lead, edits) === stage).length}</strong>
      <small>{stageDescriptions[stage]}</small>
    </button>;
  })}</div>;
}

import { scoreBand } from '../../LeadQualification/Services/qualificationPolicy';
import { effectiveStage, pipelineEntryId } from '../Services/matchedLeadsService';
import MatchedLeadsStageSelect from './MatchedLeadsStageSelect';

export default function MatchedLeadsTable({ leads, edits, onStageChange, contextName, contextLabel, leadLabel, ContactCells,
  disabled, selectable, selected, onSelect }) {
  const columns = [leadLabel, 'Company / Location', 'Website', 'Person / LinkedIn', 'Email', 'Office Phone / Mobile', contextLabel, 'Match score', 'Stage'];
  const selectedKeys = new Set(selected.map(pipelineEntryId));
  const allSelected = selectable.length > 0 && selected.length === selectable.length;
  return <div className="slq-scroll">
    <table className="ml-table">
      <thead><tr>
        <th scope="col"><input type="checkbox" aria-label="Select all visible leads" checked={allSelected}
          disabled={disabled || !selectable.length} onChange={event => onSelect(selectable.map(pipelineEntryId), event.target.checked)}/></th>
        {columns.map(column => <th scope="col" key={column}>{column}</th>)}
      </tr></thead>
      <tbody>{leads.map(lead => <tr key={`${lead.runId}:${lead.key}`}>
        <td>{lead.state !== 'Discarded' && <input type="checkbox" aria-label={`Select ${lead.name || 'lead'}`}
          checked={selectedKeys.has(pipelineEntryId(lead))} disabled={disabled}
          onChange={event => onSelect([pipelineEntryId(lead)], event.target.checked)}/>}</td>
        <ContactCells lead={lead}/>
        <td>{contextName}</td>
        <td><span className="slq-score-pill" data-band={scoreBand(lead.score)}>{lead.score}%</span></td>
        <td>{lead.state === 'Saved'
          ? <MatchedLeadsStageSelect lead={lead} value={effectiveStage(lead, edits)} onChange={onStageChange} disabled={disabled}/>
          : (lead.state === 'Pending' ? 'Pending save' : 'Discarded')}
          {lead.decidedAt && <small className="ml-decision-date">{new Date(lead.decidedAt).toLocaleDateString()}</small>}
        </td>
      </tr>)}</tbody>
    </table>
  </div>;
}

import { ContactCells } from '../../LeadQualification/components/LeadTable';
import { effectiveStage } from '../Services/leadPipelineService';
import PipelineStageSelect from './PipelineStageSelect';
const columns = ['Business Lead','Company / Location','Website','Person / LinkedIn','Email','Office Phone / Mobile','Campaign','Score','Stage'];
export default function PipelineTable({leads, edits, onStageChange}) {
  return <div className="lq-scroll"><table className="lp-table"><thead><tr>{columns.map(column => <th scope="col" key={column}>{column}</th>)}</tr></thead><tbody>{leads.map(lead => <tr key={lead.key}><ContactCells lead={lead}/><td>{lead.campaign}</td><td><span className="lq-score-pill" data-band={lead.score>=80?'high':lead.score>=50?'medium':'low'}>{lead.score}/100</span></td><td><PipelineStageSelect lead={lead} value={effectiveStage(lead, edits)} onChange={onStageChange}/></td></tr>)}</tbody></table>{!leads.length && <p className="lq-empty">No matching approved leads. Approve a qualified lead from Lead Qualification to add it here.</p>}</div>;
}

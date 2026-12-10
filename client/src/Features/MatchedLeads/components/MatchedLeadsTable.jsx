import { ContactCells } from '../../ServiceLeadQualification/components/ServiceLeadTable';
import { effectiveStage } from '../Services/matchedLeadsService';
import MatchedLeadsStageSelect from './MatchedLeadsStageSelect';
const columns = ['Opportunity','Company / Location','Website','Person / LinkedIn','Email','Office Phone / Mobile','Service','Score','Stage'];
export default function MatchedLeadsTable({leads, edits, onStageChange}) {
  return <div className="slq-scroll"><table className="ml-table"><thead><tr>{columns.map(column => <th scope="col" key={column}>{column}</th>)}</tr></thead><tbody>{leads.map(lead => <tr key={lead.key}><ContactCells lead={lead}/><td>{lead.campaign}</td><td><span className="slq-score-pill" data-band={lead.score>=80?'high':lead.score>=50?'medium':'low'}>{lead.score}/100</span></td><td><MatchedLeadsStageSelect lead={lead} value={effectiveStage(lead, edits)} onChange={onStageChange}/></td></tr>)}</tbody></table>{!leads.length && <p className="slq-empty">No matching approved leads. Approve a qualified lead from Lead Qualification to add it here.</p>}</div>;
}

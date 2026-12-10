import '../MatchedLeads.css';
import RecommendationPicker from '../../AIRecommendations/components/RecommendationPicker';
import { STAGES } from '../Services/matchedLeadsService';
export default function MatchedLeadsStageSelect({lead, value, onChange}) {
  return <div className="ml-stage"><RecommendationPicker label={`Stage for ${lead.name}`} value={value} options={STAGES.map(value=>({value,label:value}))} onChange={stage=>onChange(lead.key,stage)}/></div>;
}

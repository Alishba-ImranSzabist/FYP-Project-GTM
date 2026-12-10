import '../LeadPipeline.css';
import RecommendationPicker from '../../AIRecommendations/components/RecommendationPicker';
import { STAGES } from '../Services/leadPipelineService';
export default function PipelineStageSelect({lead, value, onChange}) {
  return <div className="lp-stage"><RecommendationPicker label={`Stage for ${lead.name}`} value={value} options={STAGES.map(value=>({value,label:value}))} onChange={stage=>onChange(lead.key,stage)}/></div>;
}

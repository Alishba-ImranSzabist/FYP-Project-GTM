import { Field, Stats } from '../../PromotionalContent/components/PromoCommon';
import { roles, types, roleLabel, defaultConfig, resolvePrompt } from '../Services/adminPromotionalService';
import { ruleLabels } from '../constants/adminPromotionalConstants';
export default function AdminContentRules({ rules, setRules, savePolicy }) {
 return (<section className="pc-card"><h2>Content Quality & Rules</h2>{Object.entries(ruleLabels).map(([k, label]) => <label className="pc-check" key={k}><input type="checkbox" checked={rules[k]} onChange={e => setRules({ ...rules, [k]: e.target.checked })}/>{label}</label>)}<div className="pc-two"><Field label="Daily generation limit"><input type="number" min="1" max="10000" value={rules.daily} onChange={e => setRules({ ...rules, daily: e.target.value })}/></Field><Field label="Regeneration limit"><input type="number" min="0" max="100" value={rules.regeneration} onChange={e => setRules({ ...rules, regeneration: e.target.value })}/></Field></div><button className="pc-primary" onClick={savePolicy}>Save Settings</button></section>);
}

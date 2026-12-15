import { Field, Stats } from '../../PromotionalContent/components/PromoCommon';
import { roles, types, roleLabel, defaultConfig, resolvePrompt } from '../Services/adminPromotionalService';
import { ruleLabels } from '../constants/adminPromotionalConstants';
export default function AdminPromoOverview({ logs }) {
 return (<><Stats items={[["Total generated", logs.length], ...types.map(t => [t, logs.filter(l => l.type === t).length])]}/><section className="pc-card"><h2>Generation by role</h2><div className="pc-table"><table><thead><tr>{['Role', 'Ads', 'Posts', 'Reels'].map(t => <th key={t}>{t}</th>)}</tr></thead><tbody>{roles.map(r => <tr key={r}><td>{roleLabel(r)}</td>{types.map(t => <td key={t}>{logs.filter(l => l.role === r && l.type === t).length}</td>)}</tr>)}</tbody></table></div></section></>);
}

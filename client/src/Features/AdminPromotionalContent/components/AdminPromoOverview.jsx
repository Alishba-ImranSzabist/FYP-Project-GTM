import { Stats } from '../../PromotionalContent/components/PromoCommon';
import { roles, types, roleLabel } from '../Services/adminPromotionalService';
export default function AdminPromoOverview({ logs }) {
  const successful = logs.filter(log => log.status === 'Success');
  return <><Stats items={[['Total generated', successful.length], ...types.map(t => [t, successful.filter(l => l.type === t).length])]}/><section className="pc-card"><h2>Generation by role</h2><div className="pc-table"><table><thead><tr>{['Role', ...types].map(t => <th key={t}>{t}</th>)}</tr></thead><tbody>{roles.map(r => <tr key={r}><td>{roleLabel(r)}</td>{types.map(t => <td key={t}>{successful.filter(l => l.role === r && l.type === t).length}</td>)}</tr>)}</tbody></table></div></section></>;
}

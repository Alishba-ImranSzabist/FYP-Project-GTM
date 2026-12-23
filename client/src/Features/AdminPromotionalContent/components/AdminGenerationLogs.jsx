import { PromoSelect, Field } from '../../PromotionalContent/components/PromoCommon';
import { roles, types, roleLabel } from '../Services/adminPromotionalService';
export default function AdminGenerationLogs({ roleFilter, setRoleFilter, typeFilter, setTypeFilter, statusFilter, setStatusFilter, logs, setDetail }) {
  const filtered = logs.filter(l => (roleFilter === 'All' || l.role === roleFilter) &&
    (typeFilter === 'All' || l.type === typeFilter) && (statusFilter === 'All' || l.status === statusFilter));
  return <section className="pc-card"><h2>Content Generation Logs</h2><div className="pc-two">
    <Field label="Role"><PromoSelect value={roleFilter} onChange={e => setRoleFilter(e.target.value)}><option>All</option>{roles.map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}</PromoSelect></Field>
    <Field label="Content type"><PromoSelect value={typeFilter} onChange={e => setTypeFilter(e.target.value)}>{['All', ...types].map(t => <option key={t}>{t}</option>)}</PromoSelect></Field>
    <Field label="Status"><PromoSelect value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>{['All', 'Success', 'Failed', 'Pending'].map(t => <option key={t}>{t}</option>)}</PromoSelect></Field>
  </div><div className="pc-table"><table><thead><tr>{['ID', 'Role', 'Type', 'Status', 'Action'].map(t => <th key={t}>{t}</th>)}</tr></thead><tbody>{filtered.map(l => <tr key={l.id}><td>{l.id.slice(0, 8)}</td><td>{roleLabel(l.role)}</td><td>{l.type}</td><td>{l.status}</td><td><button onClick={() => setDetail({ title: 'Generation details', text: `Model: ${l.model || 'Unavailable'}\nTime: ${l.createdAt}\nPrompt version: ${l.promptVersion}\nStatus: ${l.status}\nText tokens: ${l.tokens ?? 'Unavailable'}${l.error ? '\n' + l.error : ''}` })}>View</button></td></tr>)}</tbody></table>{!filtered.length && <p>No generation logs found.</p>}</div></section>;
}

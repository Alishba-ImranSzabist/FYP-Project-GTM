import { useState } from 'react';
import { Search } from 'lucide-react';
import { dateError, localToday, nextDate } from '../Services/adminQualificationValidation';
import RecommendationPicker from '../../AIRecommendations/components/RecommendationPicker';

export default function AdminQualificationLogs({ runs }) {
  const [role, setRole] = useState('All');
  const [status, setStatus] = useState('All');
  const [query, setQuery] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(0);
  const invalid = dateError(from, to);
  const rows = invalid ? [] : runs.filter((run) => (role === 'All' || run.role === role) &&
    (status === 'All' || run.status === status) &&
    [run.user, run.workspace, ...(run.providerModels ?? []), run.providerModels ? run.legacyProviderModel : run.model]
      .some((value) => value?.toLowerCase().includes(query.trim().toLowerCase())) &&
    (!from || run.date >= from) && (!to || run.date <= to));
  const picker = (label, value, values, setValue) => <RecommendationPicker label={label} value={value}
    options={values.map((item) => ({ value: item, label: item }))} onChange={(next) => { setValue(next); setPage(0); }}/>;
  return <section className="alqa-card"><div className="alqa-filters">
    {picker('Role', role, ['All', 'Business', 'Service'], setRole)}
    {picker('Status', status, ['All', 'Completed', 'Failed', 'Processing'], setStatus)}
    <label>From<input type="date" min={localToday()} aria-invalid={!!invalid} value={from} onChange={(event) => { setFrom(event.target.value); setPage(0); }}/></label>
    <label>To<input type="date" min={from && from >= localToday() ? nextDate(from) : localToday()} aria-invalid={!!invalid} value={to} onChange={(event) => { setTo(event.target.value); setPage(0); }}/></label>
    <label>Search<div className="alqa-search"><Search size={16}/><input placeholder="Search user, workspace or model" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }}/></div></label>
  </div>
  {invalid && <p role="alert" style={{ color: '#BD3434' }}>{invalid}</p>}
  <div className="alqa-scroll"><table><thead><tr>{['#', 'User', 'Workspace', 'Role', 'Model used', 'Leads', 'Status', 'Tokens', 'Time', 'Date'].map((name) => <th key={name}>{name}</th>)}</tr></thead>
    <tbody>{rows.slice(page * 5, page * 5 + 5).map((run) => <tr key={run.id}>
      <td>{run.id}</td><td>{run.user}</td><td>{run.workspace}</td><td>{run.role}</td>
      <td>{run.providerModels?.length ? run.providerModels.map((model) => <div key={model}>{model}</div>) : (run.providerModels ? run.legacyProviderModel : run.model) || 'Unavailable'}</td>
      <td>{run.leads}</td><td><span className="alqa-badge" data-status={run.status}>{run.status}</span></td>
      <td>{run.tokens}</td><td>{run.time}s</td><td>{run.date}</td>
    </tr>)}</tbody>
  </table>{!invalid && !rows.length && <p>No matching runs.</p>}</div>
  <div className="alqa-actions"><span>{rows.length} matching runs</span><button disabled={!page} onClick={() => setPage(page - 1)}>Previous</button>
    <button disabled={(page + 1) * 5 >= rows.length} onClick={() => setPage(page + 1)}>Next</button></div>
  </section>;
}

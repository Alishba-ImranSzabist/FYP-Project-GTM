import { useEffect, useState } from 'react';
import { Save, RotateCcw } from 'lucide-react';
import { criteria, defaults } from '../Services/adminQualificationDemo';
import { validWeights } from '../Services/adminQualificationValidation';
import { qualificationBands } from '../../LeadQualification/Services/qualificationPolicy';

function readDraft(key, settings) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    if (saved?.draft?.version === settings.version && ['Business', 'Service'].includes(saved.role)) return saved;
  } catch { /* Editing remains available without browser storage. */ }
  return { draft: settings, role: 'Business' };
}

export default function AdminQualificationSettings({ settings, save, saving, draftKey }) {
  const [saved] = useState(() => readDraft(draftKey, settings));
  const [role, setRole] = useState(saved.role);
  const [draft, setDraft] = useState(saved.draft);
  useEffect(() => {
    try { sessionStorage.setItem(draftKey, JSON.stringify({ role, draft })); } catch { /* Save Changes still works. */ }
  }, [draftKey, role, draft]);
  useEffect(() => {
    setDraft(current => current.version === settings.version ? current : settings);
  }, [settings]);
  const weights = draft[role] || defaults[role];
  const total = weights.reduce((sum, value) => sum + value, 0);
  return <><div className="alqa-actions">{Object.keys(criteria).map((item) => <button
    className={role === item ? 'alqa-active' : ''} key={item} onClick={() => setRole(item)}>
    {item === 'Business' ? 'Business Owner' : 'Service Provider'}</button>)}</div>
    <div className="alqa-grid"><section className="alqa-card"><h2>Scoring Criteria & Weights</h2>
      {criteria[role].map((criterion, index) => <label className="alqa-weight" key={criterion}>
        <span>{criterion}</span><input type="range" aria-label={criterion} min="0" max="100" value={weights[index]} disabled={saving}
          onChange={(event) => setDraft({ ...draft, [role]: weights.map((value, itemIndex) => itemIndex === index ? Number(event.target.value) : value) })}/>
        <b>{weights[index]}%</b></label>)}
      <p role="status">{!validWeights(draft) && <span style={{ color: '#BD3434' }}>Each role must total 100%. </span>}
        Total Weight: <strong>{total}% / 100%</strong></p>
      <div className="alqa-actions"><button disabled={saving} onClick={() => setDraft({ ...draft, [role]: defaults[role] })}><RotateCcw size={16}/> Reset Default Weights</button>
        <button className="alqa-primary" disabled={saving || !validWeights(draft)} onClick={() => save(draft)}><Save size={16}/> Save Changes</button></div>
    </section><section className="alqa-card"><h2>Qualification Thresholds</h2>
      <div className="alqa-thresholds">{qualificationBands.map(({ status, range }) =>
        <div className="alqa-badge" data-status={status} key={status}><span>{status}</span><strong>{range}%</strong></div>)}</div>
      <p className="alqa-threshold-note">These score thresholds are fixed for both roles. Saved weights determine how each criterion contributes to the score.</p>
    </section></div></>;
}

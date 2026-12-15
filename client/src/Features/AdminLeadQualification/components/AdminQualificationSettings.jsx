import { useEffect, useState } from 'react';
import { Save, RotateCcw } from 'lucide-react';
import { criteria, defaults } from '../Services/adminQualificationDemo';
import { validWeights } from '../Services/adminQualificationValidation';
import { qualificationBands } from '../../LeadQualification/Services/qualificationPolicy';

export default function AdminQualificationSettings({ settings, save }) {
  const [role, setRole] = useState('Business');
  const [draft, setDraft] = useState(settings);
  useEffect(() => setDraft(settings), [settings]);
  const weights = draft[role] || defaults[role];
  const total = weights.reduce((sum, value) => sum + value, 0);
  return <><div className="alqa-actions">{Object.keys(criteria).map((item) => <button
    className={role === item ? 'alqa-active' : ''} key={item} onClick={() => setRole(item)}>
    {item === 'Business' ? 'Business Owner' : 'Service Provider'}</button>)}</div>
    <div className="alqa-grid"><section className="alqa-card"><h2>Scoring Criteria & Weights</h2>
      {criteria[role].map((criterion, index) => <label className="alqa-weight" key={criterion}>
        <span>{criterion}</span><input type="range" min="0" max="100" value={weights[index]}
          onChange={(event) => setDraft({ ...draft, [role]: weights.map((value, itemIndex) => itemIndex === index ? Number(event.target.value) : value) })}/>
        <b>{weights[index]}%</b></label>)}
      <p role="status">{!validWeights(draft) && <span style={{ color: '#BD3434' }}>Each role must total 100%. </span>}
        Total Weight: <strong>{total}% / 100%</strong></p>
      <div className="alqa-actions"><button onClick={() => setDraft({ ...draft, [role]: defaults[role] })}><RotateCcw size={16}/> Reset Default Weights</button>
        <button className="alqa-primary" disabled={!validWeights(draft)} onClick={() => save(draft)}><Save size={16}/> Save Changes</button></div>
    </section><section className="alqa-card"><h2>Qualification Thresholds</h2>
      <div className="alqa-thresholds">{qualificationBands.map(({ status, range }) =>
        <div className="alqa-badge" data-status={status} key={status}><span>{status}</span><strong>{range}%</strong></div>)}</div>
      <p className="alqa-threshold-note">These score thresholds are fixed for both roles. Saved weights determine how each criterion contributes to the score.</p>
    </section></div></>;
}

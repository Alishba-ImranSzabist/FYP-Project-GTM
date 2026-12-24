import { Field } from '../../PromotionalContent/components/PromoCommon';
import { ruleLabels } from '../constants/adminPromotionalConstants';

export default function AdminContentRules({ rules, setRules, savePolicy, saving, selectRules, rulesLoading, rulesError }) {
  return <section className="pc-card">
    <h2>Content Quality & Rules</h2>
    <p>These rules and usage limits apply to both Business and Service Provider accounts.</p>
    {rulesLoading && <p role="status">Loading content settings…</p>}
    {rulesError && <div className="pc-row"><p role="alert">{rulesError}</p><button onClick={selectRules}>Reload content settings</button></div>}
    {rules && !rulesLoading && !rulesError && <>
    <p>{rules.imageConfigured ? 'Cloudflare credentials present' : 'Cloudflare credentials required'}</p>
    {Object.entries(ruleLabels).filter(([key]) => key !== 'reel').map(([key, label]) =>
      <label className="pc-check" key={key}><input type="checkbox" checked={rules[key]} disabled={saving} onChange={e => setRules({ ...rules, [key]: e.target.checked })}/>{label}</label>)}
    <div className="pc-two">
      <Field label="Daily image requests per user"><input disabled={saving} type="number" min="1" max="50" value={rules.daily} onChange={e => setRules({ ...rules, daily: e.target.value })}/></Field>
      <Field label="Total daily image requests"><input disabled={saving} type="number" min="1" max="100" value={rules.globalDaily} onChange={e => setRules({ ...rules, globalDaily: e.target.value })}/></Field>
      <Field label="Regeneration limit"><input disabled={saving} type="number" min="0" max="10" value={rules.regeneration} onChange={e => setRules({ ...rules, regeneration: e.target.value })}/></Field>
    </div>{Number.isFinite(rules.dailyNeuronBudget) && <small>Shared daily neuron budget: {rules.dailyNeuronBudget.toLocaleString()}. Generation stops when the request or neuron budget is reached.</small>}<button className="pc-primary" disabled={saving} onClick={savePolicy}>Save Settings</button>
    </>}
  </section>;
}

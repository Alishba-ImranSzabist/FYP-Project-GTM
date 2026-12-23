import { PromoSelect, Field } from '../../PromotionalContent/components/PromoCommon';
import { roles, typesForRole, roleLabel, defaultConfig, resolvePrompt } from '../Services/adminPromotionalService';

export default function AdminPromptConfiguration({ config, select, update, setConfig, setDetail, savePrompt, configLoading, saving }) {
  return <section className="pc-card">
    <h2>AI Prompt Configuration</h2>
    <div className="pc-two"><Field label="User role"><PromoSelect value={config.role} onChange={e => { if (!saving) select(e.target.value, config.type); }}>{roles.map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}</PromoSelect></Field>
      <Field label="Content type"><PromoSelect value={config.type} onChange={e => { if (!saving) select(config.role, e.target.value); }}>{typesForRole(config.role).map(t => <option key={t}>{t}</option>)}</PromoSelect></Field></div>
    <Field label="System Prompt — Admin only"><textarea rows={5} maxLength={4000} disabled={configLoading || saving} value={config.systemPrompt} onChange={e => update('systemPrompt', e.target.value)}/></Field>
    <Field label="Instructions for AI-generated user prompt"><textarea rows={5} maxLength={4000} disabled={configLoading || saving} value={config.userPrompt} onChange={e => update('userPrompt', e.target.value)}/></Field>
    <p>Variable: {'{{saved_context}}'} · Selected campaign or service name</p>
    {configLoading && <p>Loading prompt configuration… <button onClick={() => select(config.role, config.type)}>Retry</button></p>}
    {[['allowEdit', 'Allow users to customize the default prompt'], ['allowReset', 'Allow users to reset to default']].map(([key, label]) => <label className="pc-check" key={key}><input type="checkbox" disabled={configLoading || saving} checked={config[key]} onChange={e => update(key, e.target.checked)}/>{label}</label>)}
    <div className="pc-actions"><button disabled={configLoading || saving} onClick={() => setConfig({ ...defaultConfig(config.role, config.type), version: config.version })}>Reset to Default</button>
      <button disabled={configLoading || saving} onClick={() => setDetail({ title: 'Test Prompt — resolved text', text: resolvePrompt(config, { name: 'Sample saved item' }) })}>Test Prompt</button>
      <button className="pc-primary" disabled={configLoading || saving} onClick={savePrompt}>Save Configuration</button></div>
  </section>;
}

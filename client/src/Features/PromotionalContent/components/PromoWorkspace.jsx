import { useEffect, useRef, useState } from 'react';
import { Image, Megaphone, Clapperboard, Sparkles, ArrowLeft } from 'lucide-react';
import useAuth from '../../Auth/Hooks/useAuth';
import { PromoSelect, PromoShell, Steps, Field, Stats } from './PromoCommon';
import PromoPreview from './PromoPreview';
import usePromoSources from '../Hooks/usePromoSources';
import { types, getConfig, resolvePrompt, getHistory, getDownloadedIds, recordDownload, saveContent, generateDemo, getRules, getLogs, addLog, uid } from '../Services/promoDemo';
const labels = ['Saved history', 'Set up', 'Live progress', 'Review content'];
const phases = ['Reading saved details', 'Analyzing target audience', 'Generating selected content', 'Checking content quality', 'Preparing final preview'];
const fields = { Post: [['caption', 'Caption'], ['hashtags', 'Hashtags'], ['cta', 'Call to action']], Advertisement: [['headline', 'Headline'], ['caption', 'Ad copy'], ['cta', 'Call to action']], Reel: [['hook', 'Hook'], ['script', 'Script'], ['storyboard', 'Storyboard']] };
export default function PromoWorkspace({ role, useSources = usePromoSources }) { const { user } = useAuth(); const owner = String(user?.id || user?._id || user?.email || 'demo'); return <Workspace key={`${role}:${owner}`} role={role} owner={owner} useSources={useSources}/>; }
function Workspace({ role, owner, useSources }) {
    const key = `${role}:${owner}`, sourceLabel = role === 'business' ? 'Campaign' : 'Service';
    const { sources, loading, error, demo, useDemo } = useSources(role);
    const [history, setHistory] = useState(() => getHistory(key)), [step, setStep] = useState(0), [sourceId, setSourceId] = useState(''), [type, setType] = useState('Post'), [prompt, setPrompt] = useState(''), [editingPrompt, setEditingPrompt] = useState(false), [savedPrompt, setSavedPrompt] = useState(false), [item, setItem] = useState(null), [editing, setEditing] = useState(false), [full, setFull] = useState(false), [progress, setProgress] = useState(0), [busy, setBusy] = useState(false), [notice, setNotice] = useState(''), [query, setQuery] = useState(''), [filter, setFilter] = useState('All'), [typeFilter, setTypeFilter] = useState('All');
    const [downloadedIds, setDownloadedIds] = useState(() => getDownloadedIds(key));
    function trackDownload(id) { try { setDownloadedIds(recordDownload(key, id)); } catch (e) { setNotice("Download started, but tracking could not be saved: " + e.message); } }
    const timer = useRef(null), lock = useRef(false);
    const source = sources.find(x => x.id === sourceId);
    const config = getConfig(role, type);
    useEffect(() => () => clearInterval(timer.current), []);
    function choose(id, t = type) { setSourceId(id); setType(t); setPrompt(resolvePrompt(getConfig(role, t), sources.find(x => x.id === id))); setEditingPrompt(false); setSavedPrompt(false); setNotice(''); }
    function navigate(n) { if (busy)
        return; if (n === 1 && !prompt)
        setPrompt(resolvePrompt(config, source)); setNotice(''); setStep(n); }
    function start(regenerate = false) { if (lock.current)
        return; const selected = regenerate ? { id: item.sourceId, name: item.sourceName } : source; const text = regenerate ? item.prompt : prompt; const kind = regenerate ? item.type : type; if (!selected || !text.trim() || text.length > 4000) {
        setNotice('Select a saved item and enter a prompt of 1–4000 characters.');
        return;
    } const rules = getRules(), logs = getLogs(); const count = logs.filter(l => l.owner === owner && l.role === role && l.createdAt.slice(0, 10) === new Date().toISOString().slice(0, 10)).length; if (count >= rules.daily) {
        setNotice('Daily demo generation limit reached.');
        return;
    } if (regenerate && item.version - 1 >= rules.regeneration) {
        setNotice('Regeneration limit reached.');
        return;
    } lock.current = true; setBusy(true); setNotice(''); setEditing(false); setItem(null); setProgress(0); setStep(2); let p = 0; timer.current = setInterval(() => { p++; setProgress(p); if (p === 5) {
        clearInterval(timer.current);
        try {
            const next = generateDemo({ role, owner, source: selected, type: kind, prompt: text, version: regenerate ? item.version + 1 : 1, rootId: regenerate ? item.rootId : undefined });
            setItem(next);
            addLog({ id: uid(), owner, role, type: kind, status: 'Success', createdAt: next.createdAt, promptVersion: next.promptVersion, model: 'Frontend demo', contentId: next.id });
        }
        catch (e) {
            setNotice(e.message);
            setProgress(0);
            setStep(1);
        }
        finally {
            lock.current = false;
            setBusy(false);
        }
    } }, 550); }
    function save(status) { if (!item)
        return; const missing = fields[item.type].some(([k]) => !item[k]?.trim() || item[k].length > 2000); if (missing) {
        setNotice('Complete all content fields (maximum 2000 characters each).');
        return;
    } try {
        const next = { ...item, status };
        setHistory(saveContent(key, next));
        setItem(next);
        setEditing(false);
        setNotice(`${status} content saved in this browser.`);
        setStep(0);
    }
    catch (e) {
        setNotice(e.message);
    } }
    function open(x) { setItem({ ...x }); setEditing(false); setStep(3); setNotice(''); }
    const shown = history.filter(x => (filter === 'All' || (filter === 'Downloaded' ? downloadedIds.includes(x.id) : x.status === filter)) && (typeFilter === 'All' || x.type === typeFilter) && `${x.headline} ${x.sourceName}`.toLowerCase().includes(query.toLowerCase()));
    const titles = ['AI Promotional Content', 'Select Content Type', 'AI Content Generation', editing ? 'Edit & Review Content' : `Generated ${item?.type || type}`];
    return <PromoShell role={role}><h1>{titles[step]}</h1><p>Create content using your existing {sourceLabel.toLowerCase()} information.</p><Steps labels={labels} active={step} onChange={navigate} disabled={i => busy || (i === 2 && progress !== 5) || (i === 3 && !item)}/><p className="pc-demo">Frontend demo: simulated generation, browser-only storage. Custom prompts are saved but not interpreted by an AI model.</p>{notice && <p role="status" className="pc-notice">{notice}</p>}
    {step === 0 && <><Stats items={[['Total Generated', history.length], ['Drafts', history.filter(x => x.status === 'Draft').length], ['Approved', history.filter(x => x.status === 'Approved').length], ['Downloaded', downloadedIds.length]]}/><section className="pc-card"><h2>Create new content</h2><Field label={`Select existing ${sourceLabel}`}><PromoSelect value={sourceId} onChange={e => choose(e.target.value)}><option value="">Select {sourceLabel.toLowerCase()}</option>{sources.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</PromoSelect></Field>{loading && <p>Loading saved items…</p>}{error && <p role="alert">{error}</p>}{!loading && !sources.length && <p>No saved items available.</p>}{!loading && !demo && <button onClick={useDemo}>Use demo data</button>}<p>Saved information is loaded automatically. No details need to be entered again.</p><button className="pc-primary" disabled={!source} onClick={() => navigate(1)}>Continue to content type</button></section><section className="pc-card"><h2>Content History</h2><div className="pc-row"><input aria-label="Search content" placeholder="Search content…" value={query} onChange={e => setQuery(e.target.value)}/><PromoSelect aria-label="Content type" value={typeFilter} onChange={e => setTypeFilter(e.target.value)}>{['All', ...types].map(t => <option key={t}>{t}</option>)}</PromoSelect></div><div className="pc-actions">{['All', 'Draft', 'Approved', 'Downloaded'].map(s => <button key={s} className={filter === s ? 'pc-selected' : ''} onClick={() => setFilter(s)}>{s}</button>)}</div><div className="pc-table"><table><thead><tr>{['Title', sourceLabel, 'Type', 'Status', 'Action'].map(s => <th key={s}>{s}</th>)}</tr></thead><tbody>{shown.map(x => <tr key={x.id}><td>{x.headline}</td><td>{x.sourceName}</td><td>{x.type}</td><td><span className="pc-tag">{x.status}</span>{downloadedIds.includes(x.id) && <small> · Downloaded</small>}</td><td><button onClick={() => open(x)}>{x.status === 'Draft' ? 'Edit / View' : 'View'}</button></td></tr>)}</tbody></table>{!shown.length && <p>No matching saved content.</p>}</div></section></>}
    {step === 1 && <section className="pc-card"><h2>Content preferences</h2><Field label={`Selected ${sourceLabel}`}><PromoSelect value={sourceId} onChange={e => choose(e.target.value)}><option value="">Select {sourceLabel.toLowerCase()}</option>{sources.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</PromoSelect></Field><h3>Choose one content type</h3><div className="pc-types">{types.map((t, i) => { const Icon = [Megaphone, Image, Clapperboard][i]; return <button key={t} className={type === t ? 'pc-selected' : ''} onClick={() => choose(sourceId, t)}><Icon size={24}/><strong>{t}</strong><small>{['Headline, offer copy, CTA', 'Caption, hashtags, visual', 'Hook, script, storyboard'][i]}</small></button>; })}</div><div className="pc-row"><h3>Content Generation Prompt</h3>{config.allowEdit && <button onClick={() => setEditingPrompt(true)}>Edit Prompt</button>}</div><p>Use the default prompt or edit it before generating content.</p><textarea aria-label="Content generation prompt" rows={5} readOnly={!editingPrompt} value={prompt} onChange={e => { setPrompt(e.target.value); setSavedPrompt(false); }} maxLength={4000}/><div className="pc-row">{config.allowReset && <button onClick={() => { setPrompt(resolvePrompt(config, source)); setEditingPrompt(false); setSavedPrompt(false); }}>Reset to Default</button>}<small>{savedPrompt ? 'Prompt saved' : 'Default / unsaved prompt'}</small><button disabled={!prompt.trim()} onClick={() => { setSavedPrompt(true); setEditingPrompt(false); }}>Save Prompt</button></div><div className="pc-row"><button onClick={() => navigate(0)}><ArrowLeft size={16}/> Back</button><button className="pc-primary" disabled={!source || !prompt.trim() || editingPrompt} onClick={() => start()}><Sparkles size={16}/> Generate Content</button></div></section>}
    {step === 2 && <section className="pc-card"><h2>AI Content Generation</h2><p>Overall progress: {progress * 20}%</p><progress max={5} value={progress}/>{phases.map((p, i) => <div className="pc-phase" key={p}><span>{i + 1}. {p}</span><span className="pc-tag">{i < progress ? 'Completed' : i === progress ? 'Processing' : 'Pending'}</span></div>)}<div className="pc-row"><button disabled={busy} onClick={() => navigate(1)}>Back</button><button className="pc-primary" disabled={busy || !item} onClick={() => navigate(3)}>Review content</button></div></section>}
    {step === 3 && item && <><section className="pc-card pc-review"><div><h2>{editing ? 'Content editor' : 'AI Generated Content'}</h2><p>Generated successfully — sample content</p>{fields[item.type].map(([k, label]) => <Field key={k} label={label}><textarea rows={k === 'storyboard' ? 5 : 3} maxLength={2000} readOnly={!editing} value={item[k]} onChange={e => setItem({ ...item, [k]: e.target.value, status: 'Draft' })}/></Field>)}</div><PromoPreview item={item} full={full} setFull={setFull} onError={setNotice} onDownload={trackDownload}/></section><div className="pc-actions"><button onClick={() => navigate(1)}>Back</button>{!editing ? <button onClick={() => setEditing(true)}>Edit Content</button> : <button onClick={() => save('Draft')}>Save Draft</button>}<button onClick={() => start(true)}>Regenerate</button><button className="pc-primary" onClick={() => save('Approved')}>Approve & Save</button></div></>}
    </PromoShell>;
}

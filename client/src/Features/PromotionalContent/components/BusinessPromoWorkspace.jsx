import { useEffect, useRef, useState } from 'react';
import { Image, Megaphone, Smartphone, Sparkles, ArrowLeft, Clapperboard } from 'lucide-react';
import Button from '../../../Shared_Components/Button';
import { ROUTES } from '../../../constants/routes';
import useAuth from '../../Auth/Hooks/useAuth';
import { PromoSelect, PromoShell, Steps, Field, Stats } from './PromoCommon';
import usePromoSources from '../Hooks/usePromoSources';
import { businessContentTypes as types, businessPromoService as api } from '../Services/businessPromoService';
import { readBusinessPromoSession, writeBusinessPromoSession } from '../Services/businessPromoSession';
import BusinessPromoPreview from './BusinessPromoPreview';
import BusinessReelPreview from './BusinessReelPreview';

const labels = ['Saved history', 'Set up', 'Live progress', 'Review content'];
const fields = [['headline', 'Headline', 100], ['caption', 'Caption / ad copy', 2000], ['hashtags', 'Hashtags', 500], ['cta', 'Call to action', 60]];

export default function BusinessPromoWorkspace({ role = 'business' }) {
  const { user } = useAuth();
  const owner = String(user?.id || user?._id || '');
  return <Workspace key={`${role}:${owner}`} owner={owner} role={role}/>;
}

function Workspace({ owner, role }) {
  const isService = role === 'service_provider';
  const sourceLabel = isService ? 'Service' : 'Campaign';
  const sourceField = isService ? 'serviceId' : 'campaignId';
  const [session] = useState(() => readBusinessPromoSession(owner, role));
  const { sources, loading, error } = usePromoSources(role);
  const [history, setHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [step, setStep] = useState(session.step ?? 0);
  const [sourceId, setSourceId] = useState(session.sourceId || '');
  const [type, setType] = useState(types.includes(session.type) ? session.type : 'Post');
  const [promptRecord, setPromptRecord] = useState(session.promptRecord || null);
  const [promptBlocked, setPromptBlocked] = useState(Boolean(session.promptBlocked));
  const [prompt, setPrompt] = useState(session.prompt || '');
  const [promptLoading, setPromptLoading] = useState(false);
  const [promptRevision, setPromptRevision] = useState(0);
  const [editingPrompt, setEditingPrompt] = useState(Boolean(session.editingPrompt));
  const [item, setItem] = useState(null);
  const [activeItemId, setActiveItemId] = useState(session.itemId || null);
  const [restoring, setRestoring] = useState(Boolean(session.itemId && session.step >= 2));
  const [editing, setEditing] = useState(Boolean(session.editing));
  const [fullPreview, setFullPreview] = useState(session.step === 3 && Boolean(session.fullPreview));
  const [progress, setProgress] = useState(session.step === 2 ? session.progress || 0 : 0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState(session.query || '');
  const [filter, setFilter] = useState(session.filter || 'All');
  const [typeFilter, setTypeFilter] = useState(session.typeFilter || 'All');
  const [recoveryState, setRecoveryState] = useState(session.step === 2 && session.generation ? 'checking' : '');
  const generation = useRef(session.generation || null);
  const promptRequest = useRef(null);
  const lock = useRef(false);
  const source = sources.find(candidate => candidate.id === sourceId);

  async function reloadHistory() {
    setHistoryLoading(true);
    try { setHistory(await api.history()); } catch (e) { setNotice(e.message); }
    finally { setHistoryLoading(false); }
  }
  useEffect(() => { reloadHistory(); }, []);

  useEffect(() => {
    if (restoring && !item) return;
    const editValues = editing && item
      ? { ...Object.fromEntries(fields.map(([key]) => [key, item[key]])), ...(item.type === 'Reel' && { scenes: item.scenes }) }
      : editing && session.itemId === activeItemId ? session.editValues : null;
    writeBusinessPromoSession(owner, {
      step, sourceId, type, promptRecord, prompt, editingPrompt, promptBlocked,
      itemId: activeItemId, editing, editValues, editVersion: item?.updatedAt || session.editVersion,
      fullPreview, progress, generation: generation.current, query, filter, typeFilter,
    }, role);
  }, [owner, step, sourceId, type, promptRecord, prompt, editingPrompt, promptBlocked, activeItemId, item, editing,
    fullPreview, progress, recoveryState, busy, restoring, query, filter, typeFilter]);

  useEffect(() => {
    if (!restoring || !activeItemId) return;
    let active = true;
    api.content(activeItemId).then(entry => {
      if (!active) return;
      const restoredEdits = session.itemId === entry.id && session.editing && session.editValues &&
        session.editVersion === entry.updatedAt;
      recordItem(entry);
      if (restoredEdits) setItem({ ...entry, ...session.editValues, status: 'Draft' });
      setEditing(Boolean(restoredEdits));
      if (entry.imageState !== 'ready') setFullPreview(false);
      setProgress(entry.imageState === 'ready' ? 5 : 3);
    }).catch(e => {
      if (!active) return;
      setNotice(e.message);
      if (e.status === 404) {
        setActiveItemId(null);
        setEditing(false);
        setFullPreview(false);
        setStep(0);
      }
    }).finally(() => { if (active) setRestoring(false); });
    return () => { active = false; };
  }, [restoring, activeItemId]);

  useEffect(() => {
    if (![2, 3].includes(step) || busy || restoring) return;
    let active = true;
    let timer;
    const requestId = generation.current?.requestId;
    async function check() {
      try {
        if (requestId) {
          const result = await api.generationStatus(requestId);
          if (!active) return;
          if (result.state === 'ready') {
            generation.current = null;
            recordItem(result.content);
            setRecoveryState('');
            setNotice('');
            setProgress(result.content.imageState === 'ready' ? 5 : 3);
            return;
          }
          setRecoveryState(result.state);
          if (result.message) setNotice(result.message);
          if (['failed', 'interrupted'].includes(result.state)) return;
        } else if (activeItemId && item?.imageState === 'generating') {
          const next = await api.content(activeItemId);
          if (!active) return;
          recordItem(next);
          if (next.imageState !== 'generating') {
            setProgress(5);
            if (next.imageError) setNotice(next.imageError);
            return;
          }
        } else return;
      } catch (e) {
        if (!active) return;
        setNotice(e.message);
      }
      if (active) timer = setTimeout(check, 2500);
    }
    check();
    return () => { active = false; clearTimeout(timer); };
  }, [step, busy, restoring, activeItemId, item?.imageState]);

  useEffect(() => {
    if (!busy || !activeItemId || item?.type !== 'Reel') return;
    let active = true;
    let timer;
    async function checkScenes() {
      try {
        const next = await api.content(activeItemId);
        if (active) setItem(previous => previous?.id === next.id
          ? { ...previous, reelScenesReady: next.reelScenesReady } : previous);
      } catch { /* The active generation request handles connection errors. */ }
      if (active) timer = setTimeout(checkScenes, 2500);
    }
    checkScenes();
    return () => { active = false; clearTimeout(timer); };
  }, [busy, activeItemId, item?.type]);

  useEffect(() => {
    if (step !== 1 || !sourceId || promptRecord) return;
    let active = true;
    setPromptLoading(true);
    setNotice('');
    const key = `${sourceId}:${type}:${promptRevision}`;
    if (promptRequest.current?.key !== key) {
      promptRequest.current = { key, promise: api.prompt({ [sourceField]: sourceId, type }) };
    }
    promptRequest.current.promise.then(record => {
      if (!active) return;
      setPromptRecord(record);
      setPrompt(record.prompt);
      setPromptLoading(false);
    }).catch(e => {
      if (active) {
        promptRequest.current = null;
        setNotice(e.message);
      }
    }).finally(() => { if (active) setPromptLoading(false); });
    return () => { active = false; };
  }, [step, sourceId, type, promptRevision, promptRecord]);

  function choose(id, nextType = type) {
    if (id === sourceId && nextType === type) return;
    setSourceId(id);
    setType(nextType);
    setPromptRecord(null);
    setPromptBlocked(false);
    promptRequest.current = null;
    setPrompt('');
    setEditingPrompt(false);
    setNotice('');
  }

  function recordItem(next) {
    setItem(next);
    setActiveItemId(next.id);
    setHistory(previous => [next, ...previous.filter(entry => entry.id !== next.id)]);
  }

  function start(regenerate = false) {
    if (lock.current || (!regenerate && (!source || !promptRecord || !prompt.trim() || promptBlocked))) return;
    if (!regenerate && new Date(promptRecord.expiresAt).getTime() <= Date.now()) {
      setPromptBlocked(true);
      setNotice('Your generated prompt expired. Generate a new prompt.');
      return;
    }
    const body = regenerate ? { regenerateId: item.id } : {
      [sourceField]: sourceId, type, promptId: promptRecord.id, prompt: prompt.trim(),
    };
    return runGeneration(body);
  }

  async function runGeneration(body, forceNew = false) {
    if (lock.current) return;
    const signature = JSON.stringify(body);
    if (forceNew || generation.current?.signature !== signature) {
      generation.current = { signature, requestId: crypto.randomUUID(), body };
    }
    const previous = item || history.find(entry => entry.id === body.regenerateId);
    lock.current = true;
    setBusy(true);
    setNotice('');
    setEditing(false);
    setFullPreview(false);
    setItem(null);
    setActiveItemId(null);
    setRecoveryState('checking');
    setProgress(1);
    setStep(2);
    // Save the request identity before starting inference so a reload cannot duplicate it.
    writeBusinessPromoSession(owner, {
      step: 2, sourceId, type, promptRecord, prompt, editingPrompt: false,
      itemId: null, editing: false, fullPreview: false, progress: 1,
      generation: generation.current, query, filter, typeFilter,
    }, role);
    let draft;
    try {
      draft = await api.generate({ ...body, requestId: generation.current.requestId });
      generation.current = null;
      setRecoveryState('');
      recordItem(draft);
      setProgress(3);
      const next = await (draft.type === 'Reel' ? api.generateReel(draft.id) : api.generateImage(draft.id));
      recordItem(next);
      setProgress(5);
      if (next.imageState !== 'ready') setNotice(next.imageError || 'Media generation can be retried from the saved draft.');
    } catch (e) {
      setNotice(e.message);
      if (draft) {
        try { recordItem(await api.content(draft.id)); } catch { /* Saved draft can be restored later. */ }
        setProgress(5);
      } else if (e.fieldErrors?.promptId && !body.regenerateId) {
        generation.current = null;
        setRecoveryState('');
        setPromptBlocked(true);
        setStep(1);
      } else if (e.status === 0 || e.status === 409 || e.status >= 500) {
        setRecoveryState('checking');
      } else {
        generation.current = null;
        setRecoveryState('');
        if (body.regenerateId && previous) {
          recordItem(previous);
          setStep(3);
        } else setStep(1);
        await reloadHistory();
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function retryGeneration() {
    const body = generation.current?.body;
    if (body) return runGeneration(body, ['failed', 'interrupted'].includes(recoveryState));
  }

  async function retryImage() {
    if (lock.current || !item) return;
    lock.current = true;
    setBusy(true);
    setNotice('');
    try {
      const next = await (item.type === 'Reel' ? api.generateReel(item.id) : api.generateImage(item.id));
      recordItem(next);
      setProgress(5);
      if (next.imageState !== 'ready') setNotice(next.imageError);
    } catch (e) {
      setNotice(e.message);
      try { recordItem(await api.content(item.id)); } catch { /* Keep the saved draft available. */ }
    }
    finally { lock.current = false; setBusy(false); }
  }

  async function save(status) {
    if (lock.current || !item) return;
    if (!item.headline.trim() || !item.caption.trim() || !item.cta.trim()) {
      setNotice('Complete the headline, caption and call to action first.');
      return;
    }
    if (item.type === 'Reel' && (item.scenes?.length !== 3 || item.scenes.some(scene => !scene.text.trim()))) {
      setNotice('Complete the text for all three Reel scenes.');
      return;
    }
    lock.current = true;
    setBusy(true);
    try {
      const body = Object.fromEntries(fields.map(([key]) => [key, item[key] || '']));
      const next = await api.save(item.id, { ...body, status, ...(item.type === 'Reel' && { sceneTexts: item.scenes.map(scene => scene.text) }) });
      recordItem(next);
      setEditing(false);
      setFullPreview(false);
      setNotice(`${status} content saved.`);
      if (next.type === 'Reel' && status === 'Draft' && next.imageState !== 'ready') {
        setNotice('Draft saved. Generate the updated Reel to preview your changes.');
      } else setStep(0);
    } catch (e) { setNotice(e.message); }
    finally { lock.current = false; setBusy(false); }
  }

  async function trackDownload(id) {
    const next = await api.downloaded(id);
    recordItem(next);
  }

  function open(entry) {
    generation.current = null;
    setRecoveryState('');
    recordItem({ ...entry });
    setEditing(false);
    setFullPreview(false);
    setNotice('');
    choose(entry.sourceId, entry.type);
    setStep(3);
  }

  function navigate(index) {
    if (busy) return;
    setNotice('');
    setFullPreview(false);
    setStep(index);
    if (index === 0) reloadHistory();
  }

  const shown = history.filter(entry =>
    (filter === 'All' || (filter === 'Downloaded' ? entry.downloadedAt : entry.status === filter)) &&
    (typeFilter === 'All' || entry.type === typeFilter) &&
    `${entry.headline} ${entry.sourceName}`.toLowerCase().includes(query.toLowerCase()));
  const titles = ['AI Promotional Content', 'Select Content Type', 'AI Content Generation', editing ? 'Edit & Review Content' : `Generated ${item?.type || type}`];
  const checkingGeneration = !item && ['checking', 'generating'].includes(recoveryState);
  const checkingImage = item?.imageState === 'generating';
  const processing = busy || checkingGeneration || checkingImage;
  const reel = (item?.type || type) === 'Reel';
  const Preview = reel ? BusinessReelPreview : BusinessPromoPreview;
  return <PromoShell role={role}>
    <Button variant="ghost" size="sm" icon={ArrowLeft} to={ROUTES.dashboard} className="pc-dashboard-back">Back to Dashboard</Button>
    <h1>{titles[step]}</h1>
    <p>Create content using your existing {isService ? 'service listing' : 'campaign'} information.</p>
    <Steps labels={labels} active={step} onChange={navigate} disabled={index => busy || (index === 1 && !source) || (index === 2 && progress !== 5) || (index === 3 && !item)}/>
    {notice && <p role="status" className="pc-notice">{notice}</p>}

    {step === 0 && <>
      <Stats items={[['Total Generated', history.length], ['Drafts', history.filter(x => x.status === 'Draft').length], ['Approved', history.filter(x => x.status === 'Approved').length], ['Downloaded', history.filter(x => x.downloadedAt).length]]}/>
      <section className="pc-card">
        <h2>Create new content</h2>
        <Field label={`Select existing ${sourceLabel}`}><PromoSelect value={sourceId} onChange={e => choose(e.target.value)}><option value="">Select {sourceLabel}</option>{sources.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</PromoSelect></Field>
        {loading && <p>Loading saved items…</p>}{error && <p role="alert">{error}</p>}
        {!loading && !sources.length && <p>No saved {isService ? 'service listings' : 'campaigns'} available.</p>}
        <p>Saved information is loaded automatically.</p>
        <button className="pc-primary" disabled={!source} onClick={() => navigate(1)}>Continue to content type</button>
      </section>
      <section className="pc-card">
        <div className="pc-row"><h2>Content History</h2><button onClick={reloadHistory} disabled={historyLoading}>Refresh</button></div>
        <div className="pc-row"><input aria-label="Search content" placeholder="Search content…" value={query} onChange={e => setQuery(e.target.value)}/><PromoSelect aria-label="Content type" value={typeFilter} onChange={e => setTypeFilter(e.target.value)}>{['All', ...types].map(value => <option key={value}>{value}</option>)}</PromoSelect></div>
        <div className="pc-actions">{['All', 'Draft', 'Approved', 'Downloaded'].map(value => <button key={value} className={filter === value ? 'pc-selected' : ''} onClick={() => setFilter(value)}>{value}</button>)}</div>
        <div className="pc-table"><table><thead><tr>{['Title', sourceLabel, 'Type', 'Status', 'Action'].map(value => <th key={value}>{value}</th>)}</tr></thead><tbody>
          {shown.map(entry => <tr key={entry.id}><td>{entry.headline}</td><td>{entry.sourceName}</td><td>{entry.type}</td><td><span className="pc-tag">{entry.status}</span>{entry.downloadedAt && <small> · Downloaded</small>}{entry.imageState !== 'ready' && <small> · {entry.type === 'Reel' ? 'Reel' : 'Image'} {entry.imageState}</small>}</td><td><button onClick={() => open(entry)}>{entry.status === 'Draft' ? 'Edit / View' : 'View'}</button></td></tr>)}
        </tbody></table>{historyLoading ? <p>Loading content history…</p> : !shown.length && <p>No matching saved content.</p>}</div>
      </section>
    </>}

    {step === 1 && <section className="pc-card">
      <h2>Content preferences</h2>
      <Field label={`Selected ${sourceLabel}`}><PromoSelect value={sourceId} onChange={e => choose(e.target.value)}>{sources.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</PromoSelect></Field>
      <h3>Choose one content type</h3>
      <div className="pc-types pc-business-types">{types.map((value, i) => {
        const Icon = [Megaphone, Image, Smartphone, Clapperboard][i];
        return <button key={value} className={type === value ? 'pc-selected' : ''} onClick={() => choose(sourceId, value)}><Icon size={24}/><strong>{value}</strong><small>{['Headline, offer copy, CTA', 'Caption, hashtags, visual', 'Vertical image for stories and status', '15-second video, 3 AI scenes'][i]}</small></button>;
      })}</div>
      {type === 'Reel' && <p>Creates a 15-second silent vertical video using three AI-generated images from your daily image quota.</p>}
      <div className="pc-row"><h3>Content Generation Prompt</h3>{promptRecord?.allowEdit && <button onClick={() => setEditingPrompt(true)}>Edit Prompt</button>}</div>
      <p>{promptLoading ? 'AI is preparing your personalized prompt…' : 'Review the AI-generated prompt or customize it before generating content.'}</p>
      <textarea aria-label="Content generation prompt" rows={5} value={prompt} maxLength={4000} readOnly={!editingPrompt} onChange={e => setPrompt(e.target.value)}/>
      <div className="pc-row">
        {promptRecord?.allowReset && <button onClick={() => { setPrompt(promptRecord.prompt); setEditingPrompt(false); }}>Reset to AI Prompt</button>}
        <button disabled={promptLoading} onClick={() => { setPromptRecord(null); setPromptBlocked(false); setPrompt(''); setEditingPrompt(false); setPromptRevision(value => value + 1); }}>Regenerate Prompt</button>
        {editingPrompt && <button onClick={() => setEditingPrompt(false)} disabled={!prompt.trim()}>Save Prompt</button>}
      </div>
      {promptBlocked && <small role="status">Regenerate the prompt to continue.</small>}
      <div className="pc-row"><button onClick={() => navigate(0)}><ArrowLeft size={16}/> Back</button><button className="pc-primary" disabled={!source || !promptRecord || !prompt.trim() || editingPrompt || promptLoading || promptBlocked} onClick={() => start()}><Sparkles size={16}/> Generate Content</button></div>
    </section>}

    {step === 2 && <section className="pc-card">
      <h2>AI Content Generation</h2>
      <p>{processing ? `Overall progress: ${progress * 20}%` : item?.imageState === 'ready' ? 'Overall progress: 100%' : item ? 'Text draft saved' : restoring ? 'Restoring saved generation…' : 'Generation needs attention.'}</p>
      <progress max={5} value={progress}/>
      {[`Reading saved ${isService ? 'service listing' : 'campaign'} details`, reel ? 'Generating copy and three scenes' : 'Generating promotional copy', 'Saving text draft', reel ? 'Generating scene images and rendering MP4' : 'Generating AI image', 'Preparing final preview'].map((phase, i) =>
        <div className="pc-phase" key={phase}><span>{i + 1}. {phase}</span><span className="pc-tag">{!processing && i >= 3 && item?.imageState !== 'ready' ? 'Action needed' : i < progress ? 'Completed' : i === progress && processing ? 'Processing' : 'Pending'}</span></div>)}
      {checkingGeneration && <p>Checking the saved generation request. You can stay on this page.</p>}
      {['missing', 'failed', 'interrupted'].includes(recoveryState) && <button disabled={busy} onClick={retryGeneration}>Retry Generation</button>}
      {activeItemId && !item && !restoring && <button onClick={() => setRestoring(true)}>Restore Saved Content</button>}
      {reel && item && <p>{item.reelScenesReady || 0}/3 scene images saved.</p>}
      {item && ['pending', 'failed'].includes(item.imageState) && <button disabled={busy} onClick={retryImage}>Continue {reel ? 'Reel' : 'Image'} Generation</button>}
      <div className="pc-row"><button disabled={busy} onClick={() => navigate(1)}>Back</button><button className="pc-primary" disabled={busy || !item} onClick={() => navigate(3)}>Review content</button></div>
    </section>}

    {step === 3 && !item && <section className="pc-card">
      <h2>Review content</h2>
      <p>{restoring ? 'Restoring your saved content…' : 'Your saved review could not be loaded.'}</p>
      {!restoring && <button onClick={() => setRestoring(true)}>Restore Saved Content</button>}
    </section>}
    {step === 3 && item && <>
      <section className="pc-card pc-review">
        <div><h2>{editing ? 'Content editor' : 'AI Generated Content'}</h2><p>{item.imageState === 'ready' ? 'Generated successfully' : `Text draft saved. ${reel ? 'Reel' : 'Image'} generation is pending.`}</p>
          {fields.map(([key, label, max]) => <Field key={key} label={label}><textarea rows={key === 'caption' ? 5 : 2} maxLength={max} readOnly={!editing} value={item[key] || ''} onChange={e => setItem(previous => ({ ...previous, [key]: e.target.value, status: 'Draft' }))}/></Field>)}
          {reel && <>
            <h3>On-screen scene text</h3>
            {item.scenes?.map((scene, index) => <Field key={index} label={[`Scene 1 · Hook (0–5s)`, `Scene 2 · Benefit (5–10s)`, `Scene 3 · Call to action (10–15s)`][index]}>
              <textarea rows={2} maxLength={90} readOnly={!editing} value={scene.text} onChange={e => {
                const text = e.target.value;
                setItem(previous => ({ ...previous, status: 'Draft', scenes: previous.scenes.map((entry, i) => i === index ? { ...entry, text } : entry) }));
              }}/>
            </Field>)}
          </>}
          <small>Text model: {item.model}</small>
        </div>
        <Preview key={item.id} item={item} editing={editing} busy={busy} full={fullPreview} setFull={setFullPreview} onRetry={retryImage} onDownloaded={trackDownload} onError={setNotice}/>
      </section>
      <div className="pc-actions">
        <button disabled={busy} onClick={() => navigate(1)}>Back</button>
        {!editing ? <button disabled={busy || checkingImage} onClick={() => setEditing(true)}>Edit Content</button> : <button disabled={busy} onClick={() => save('Draft')}>Save Draft</button>}
        <button disabled={busy || editing || checkingImage} onClick={() => start(true)}>Regenerate</button>
        <button className="pc-primary" disabled={busy || item.imageState !== 'ready' || (reel && editing)} onClick={() => save('Approved')}>Approve & Save</button>
      </div>
    </>}
  </PromoShell>;
}

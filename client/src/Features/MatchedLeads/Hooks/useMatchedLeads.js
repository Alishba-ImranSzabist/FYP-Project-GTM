import { useEffect, useRef, useState } from 'react';
import { filterLeads, pipelineEntryId, STAGES } from '../Services/matchedLeadsService';
import { readQualificationView, saveQualificationView } from '../../LeadQualification/Services/qualificationView';

export default function useMatchedLeads(contextId, { api, title, historyTitle, previousStages, viewKey }) {
  const [restored] = useState(() => readQualificationView(viewKey));
  const [contexts, setContexts] = useState([]);
  const [contextsReady, setContextsReady] = useState(false);
  const [loaded, setLoaded] = useState({ contextId: '', leads: [] });
  const [query, setQuery] = useState(typeof restored.query === 'string' ? restored.query : '');
  const [filter, setFilter] = useState(STAGES.includes(restored.filter) ? restored.filter : 'All');
  const [edits, setEdits] = useState(() => Object.fromEntries(Object.entries(restored.edits || {}).filter(([, stage]) => STAGES.includes(stage))));
  const [selection, setSelection] = useState(() => new Set(Array.isArray(restored.selection) ? restored.selection : []));
  const [viewHistory, setViewHistory] = useState(restored.viewHistory === true);
  const [saving, setSaving] = useState('');
  const savingRef = useRef(false);
  const draftRevision = useRef(restored.revision);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState(0);

  const context = contexts.find(item => item.id === contextId);
  const activeContextId = context?.id;
  const loading = !contextsReady || Boolean(activeContextId && loaded.contextId !== contextId);
  const leads = activeContextId && loaded.contextId === contextId ? loaded.leads : [];

  useEffect(() => {
    let current = true;
    api.contexts().then(items => {
      if (current) setContexts(items);
    }).catch(err => {
      if (current) setError(err.message);
    }).finally(() => {
      if (current) setContextsReady(true);
    });
    return () => { current = false; };
  }, [api, retry]);

  useEffect(() => {
    if (!activeContextId) return;
    let current = true;
    api.leads(activeContextId).then(({ leads: items, revision }) => {
      if (current) {
        const sameRevision = draftRevision.current === revision;
        draftRevision.current = revision;
        setLoaded({ contextId: activeContextId, leads: items, revision });
        const savedKeys = new Set(items.filter(lead => lead.state === 'Saved').map(lead => lead.key));
        const entries = new Set(items.filter(lead => lead.state !== 'Discarded').map(pipelineEntryId));
        setEdits(previous => sameRevision ? Object.fromEntries(Object.entries(previous).filter(([key]) => savedKeys.has(key))) : {});
        setSelection(previous => new Set([...previous].filter(id => entries.has(id))));
      }
    }).catch(err => {
      if (current) {
        setError(err.message);
        setLoaded({ contextId: activeContextId, leads: [] });
      }
    });
    return () => { current = false; };
  }, [activeContextId, api, retry]);

  useEffect(() => {
    if (!contextId || loaded.contextId !== contextId || loaded.revision === undefined) return;
    saveQualificationView(viewKey, { query, filter, edits, selection: [...selection], viewHistory, revision: loaded.revision });
  }, [viewKey, contextId, loaded.contextId, loaded.revision, query, filter, edits, selection, viewHistory]);

  function changeStage(key, stage) {
    const lead = leads.find(item => item.key === key && item.state === 'Saved');
    if (!lead || saving) return;
    setNotice('');
    setEdits(previous => {
      const next = { ...previous };
      if (stage === lead.stage) delete next[key];
      else next[key] = stage;
      return next;
    });
  }

  const dirty = Object.keys(edits).length > 0;
  const activeLeads = leads.filter(lead => lead.state !== 'Discarded');
  const historyLeads = leads.filter(lead => lead.state !== 'Pending');
  const visible = filterLeads(viewHistory ? historyLeads : activeLeads, query, filter, edits);
  const selectable = visible.filter(lead => lead.state !== 'Discarded');
  const selected = selectable.filter(lead => selection.has(pipelineEntryId(lead)));
  const saveable = selected.filter(lead => lead.state === 'Pending');

  function selectLeads(entries, checked) {
    setSelection(previous => {
      const next = new Set(previous);
      for (const entry of entries) {
        if (checked) next.add(entry);
        else next.delete(entry);
      }
      return next;
    });
  }

  function changeView(showHistory) {
    setViewHistory(showHistory);
    setSelection(new Set());
    setFilter('All');
    setQuery('');
    setNotice('');
  }

  async function decide(decision) {
    const target = decision === 'Saved' ? saveable : selected;
    const stages = decision === 'Saved' ? { ...edits } : {};
    if (savingRef.current || loading || !context || (!target.length && !Object.keys(stages).length)) return;
    if (decision === 'Saved' && target.length && previousStages) {
      for (const [key, stage] of Object.entries(previousStages(target, contextId))) {
        if (STAGES.includes(stage)) stages[key] = stage;
      }
    }
    savingRef.current = true;
    setSaving(decision);
    setError('');
    setNotice('');
    try {
      const items = target.map(({ key, runId, state }) => ({ key, runId, expectedState: state }));
      const updated = await api.decide(contextId, { decision, items, stages, expectedRevision: loaded.revision });
      draftRevision.current = updated.revision;
      setLoaded({ contextId, ...updated });
      setSelection(new Set());
      if (decision === 'Saved') {
        setEdits({});
        setNotice(target.length ? `Selected leads saved to ${title}.` : 'Stage changes saved.');
      } else {
        setEdits(previous => {
          const next = { ...previous };
          for (const lead of target) delete next[lead.key];
          return next;
        });
        setNotice(`Selected leads discarded. You can view them in ${historyTitle}.`);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      savingRef.current = false;
      setSaving('');
    }
  }

  function resetStageChanges() {
    setEdits({});
    setNotice('Unsaved changes discarded.');
  }

  function discardStageDraft() {
    if (loaded.revision !== undefined) saveQualificationView(viewKey, {
      query, filter, edits: {}, selection: [...selection], viewHistory, revision: loaded.revision,
    });
  }

  function reload() {
    setError('');
    setContextsReady(false);
    setLoaded({ contextId: '', leads: [] });
    setSelection(new Set());
    setRetry(value => value + 1);
  }

  return { contexts, context, loading, saving, activeLeads, historyLeads, visible, viewHistory, changeView,
    savedLeads: activeLeads.filter(lead => lead.state === 'Saved'), selectable, selected, selectLeads,
    canSave: saveable.length > 0 || dirty, query, setQuery, filter, setFilter, edits, changeStage,
    save: () => decide('Saved'), discard: () => decide('Discarded'), resetStageChanges, discardStageDraft, reload, error, notice, dirty };
}

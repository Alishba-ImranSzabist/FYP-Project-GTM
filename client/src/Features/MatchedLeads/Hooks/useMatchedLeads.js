import { addPipelineDemo } from '../Services/matchedLeadsDemo';
import { useState } from 'react';
import useServiceQualificationStore from '../../ServiceLeadQualification/Hooks/useServiceQualificationStore';
import { approvedLeads, filterLeads, applyStageChanges, STAGES } from '../Services/matchedLeadsService';
export default function useMatchedLeads(user) {
  const { store, commit, error } = useServiceQualificationStore(user);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All');
  const [edits, setEdits] = useState({});
  const [notice, setNotice] = useState('');
  const leads = approvedLeads(store.pipeline);
  function changeStage(key, stage) {
    if (!STAGES.includes(stage)) return;
    const lead = leads.find(item => item.key === key);
    if (!lead) return;
    setNotice('');
    setEdits(previous => { const next = {...previous}; if (stage === (lead.stage ?? 'Qualified')) delete next[key]; else next[key] = stage; return next; });
  }
  function save() {
    if (!Object.keys(edits).length) return;
    if (commit(applyStageChanges(store, edits))) { setEdits({}); setNotice('Changes saved.'); }
  }
  function loadDemo() { if (commit(addPipelineDemo(store))) { setNotice('Demo leads loaded — fictional contacts only.'); setFilter('All'); setQuery(''); } }
  function discard() { if (!Object.keys(edits).length || !window.confirm('Discard unsaved stage changes?')) return; setEdits({}); setNotice('Unsaved changes discarded.'); }
  return {loadDemo, leads, visible: filterLeads(leads, query, filter), query, setQuery, filter, setFilter, edits, changeStage, save, discard, error, notice, dirty: Object.keys(edits).length > 0};
}

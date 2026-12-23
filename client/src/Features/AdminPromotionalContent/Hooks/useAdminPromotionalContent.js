import { useEffect, useRef, useState } from 'react';
import { roles, typesForRole, defaultConfig, loadConfig, persistConfig, loadRules, persistRules, loadLogs } from '../Services/adminPromotionalService';
import { validPrompt, validRules } from '../Services/adminPromotionalValidation';

export default function useAdminPromotionalContent() {
  const [tab, setTab] = useState(0);
  const [config, setConfig] = useState(() => defaultConfig(roles[0], typesForRole(roles[0])[0]));
  const [rules, setRules] = useState(null);
  const [logs, setLogs] = useState([]);
  const [notice, setNotice] = useState('');
  const [roleFilter, setRoleFilter] = useState('All');
  const [typeFilter, setTypeFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');
  const [detail, setDetail] = useState(null);
  const [configLoading, setConfigLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const sequence = useRef(0);
  const rulesSequence = useRef(0);

  async function select(role, type) {
    const selectedType = typesForRole(role).includes(type) ? type : typesForRole(role)[0];
    const id = ++sequence.current;
    setConfigLoading(true);
    setNotice('');
    setConfig(defaultConfig(role, selectedType));
    try {
      const next = await loadConfig(role, selectedType);
      if (sequence.current === id) { setConfig(next); setConfigLoading(false); }
    } catch (error) {
      if (sequence.current === id) setNotice(error.message);
    }
  }

  useEffect(() => {
    select(roles[0], typesForRole(roles[0])[0]);
    selectRules();
  }, []);
  useEffect(() => {
    if (tab === 0 || tab === 3) loadLogs().then(setLogs).catch(e => setNotice(e.message));
  }, [tab]);

  const update = (key, value) => setConfig(current => ({ ...current, [key]: value }));
  async function selectRules() {
    const id = ++rulesSequence.current;
    setRules(null);
    try {
      const next = await loadRules();
      if (id === rulesSequence.current) setRules(next);
    } catch (e) { if (id === rulesSequence.current) setNotice(e.message); }
  }
  async function savePrompt() {
    if (configLoading || saving) return;
    if (!validPrompt(config)) { setNotice('Both prompts must contain 1-4000 characters.'); return; }
    setSaving(true);
    try {
      setConfig(await persistConfig(config));
      setNotice(config.role === 'business' ? 'Business prompt configuration saved.' : 'Service prompt configuration saved.');
    } catch (e) { setNotice(e.message); }
    finally { setSaving(false); }
  }
  async function savePolicy() {
    if (!rules || saving) return;
    if (!validRules(rules)) { setNotice('Enter valid daily and regeneration limits.'); return; }
    setSaving(true);
    try { setRules(await persistRules(rules)); setNotice('Content settings saved for both roles.'); }
    catch (e) { setNotice(e.message); }
    finally { setSaving(false); }
  }
  return { tab, setTab, config, setConfig, rules, setRules, notice, setNotice, roleFilter, setRoleFilter, typeFilter,
    setTypeFilter, statusFilter, setStatusFilter, detail, setDetail, logs, update, select, savePrompt, savePolicy, configLoading, saving, selectRules };
}

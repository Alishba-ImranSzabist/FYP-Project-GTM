import { useEffect, useRef, useState } from 'react';
import useAuth from '../../Auth/Hooks/useAuth';
import { roles, types, defaultConfig, loadConfig, persistConfig, loadRules, persistRules, loadLogs } from '../Services/adminPromotionalService';
import { validPrompt, validRules } from '../Services/adminPromotionalValidation';

function readSession(key) {
  try { return JSON.parse(sessionStorage.getItem(key)) || {}; } catch { return {}; }
}

function writeSession(key, changes) {
  try { sessionStorage.setItem(key, JSON.stringify({ ...readSession(key), ...changes })); }
  catch { /* Server saves remain available without browser storage. */ }
}

export default function useAdminPromotionalContent() {
  const { user } = useAuth();
  const sessionKey = `gtm:admin-promo:${user?.id || user?._id}`;
  const [session] = useState(() => readSession(sessionKey));
  const role = roles.includes(session.role) ? session.role : roles[0];
  const type = types.includes(session.type) ? session.type : types[0];
  const [tab, setTab] = useState([0, 1, 2, 3].includes(session.tab) ? session.tab : 0);
  const [config, setConfig] = useState(() => defaultConfig(role, type));
  const [rules, setRules] = useState(null);
  const [logs, setLogs] = useState([]);
  const [notice, setNotice] = useState('');
  const [roleFilter, setRoleFilter] = useState(roles.includes(session.roleFilter) ? session.roleFilter : 'All');
  const [typeFilter, setTypeFilter] = useState(types.includes(session.typeFilter) ? session.typeFilter : 'All');
  const [statusFilter, setStatusFilter] = useState(['Success', 'Failed', 'Pending'].includes(session.statusFilter) ? session.statusFilter : 'All');
  const [detail, setDetail] = useState(null);
  const [configLoading, setConfigLoading] = useState(true);
  const [configError, setConfigError] = useState('');
  const [rulesLoading, setRulesLoading] = useState(true);
  const [rulesError, setRulesError] = useState('');
  const [logsLoading, setLogsLoading] = useState(true);
  const [logsError, setLogsError] = useState('');
  const [logsAttempt, setLogsAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const saveInProgress = useRef(false);
  const sequence = useRef(0);
  const rulesSequence = useRef(0);

  async function select(role, type) {
    if (saveInProgress.current) return;
    const id = ++sequence.current;
    setConfigLoading(true);
    setConfigError('');
    setNotice('');
    setConfig(defaultConfig(role, type));
    try {
      const next = await loadConfig(role, type);
      if (sequence.current === id) {
        const draft = readSession(sessionKey).configDraft;
        setConfig(draft?.role === role && draft.type === type && draft.version === next.version ? { ...next, ...draft } : next);
      }
    } catch (error) {
      if (sequence.current === id) setConfigError(error.message);
    } finally {
      if (sequence.current === id) setConfigLoading(false);
    }
  }

  async function selectRules() {
    if (saveInProgress.current) return;
    const id = ++rulesSequence.current;
    setRulesLoading(true);
    setRulesError('');
    setNotice('');
    try {
      const next = await loadRules();
      if (id === rulesSequence.current) {
        const draft = readSession(sessionKey).rulesDraft;
        setRules(draft?.version === next.version ? { ...next, ...draft } : next);
      }
    } catch (error) {
      if (id === rulesSequence.current) setRulesError(error.message);
    } finally {
      if (id === rulesSequence.current) setRulesLoading(false);
    }
  }

  useEffect(() => {
    select(role, type);
    selectRules();
    return () => { sequence.current++; rulesSequence.current++; };
  }, []);
  useEffect(() => {
    writeSession(sessionKey, { tab, role: config.role, type: config.type, roleFilter, typeFilter, statusFilter });
  }, [sessionKey, tab, config.role, config.type, roleFilter, typeFilter, statusFilter]);
  useEffect(() => {
    if (!configLoading && !configError) {
      const { role, type, systemPrompt, userPrompt, allowEdit, allowReset, version } = config;
      writeSession(sessionKey, { configDraft: { role, type, systemPrompt, userPrompt, allowEdit, allowReset, version } });
    }
  }, [sessionKey, config, configLoading, configError]);
  useEffect(() => {
    if (rules && !rulesLoading && !rulesError) {
      const { claims, spam, approval, format, daily, globalDaily, regeneration, version } = rules;
      writeSession(sessionKey, { rulesDraft: { claims, spam, approval, format, daily, globalDaily, regeneration, version } });
    }
  }, [sessionKey, rules, rulesLoading, rulesError]);
  useEffect(() => {
    if (tab !== 0 && tab !== 3) return;
    let current = true;
    setLogsLoading(true);
    setLogsError('');
    loadLogs().then(next => { if (current) setLogs(next); })
      .catch(error => { if (current) setLogsError(error.message); })
      .finally(() => { if (current) setLogsLoading(false); });
    return () => { current = false; };
  }, [tab, logsAttempt]);

  const update = (key, value) => setConfig(current => ({ ...current, [key]: value }));
  async function savePrompt() {
    if (configLoading || configError || saveInProgress.current) return;
    if (!validPrompt(config)) { setNotice('Both prompts must contain 1-4000 characters.'); return; }
    saveInProgress.current = true;
    setSaving(true);
    try {
      setConfig(await persistConfig(config));
      setNotice(config.role === 'business' ? 'Business prompt configuration saved.' : 'Service prompt configuration saved.');
    } catch (error) {
      if (error.status === 409) setConfigError(error.message);
      else setNotice(error.message);
    } finally {
      saveInProgress.current = false;
      setSaving(false);
    }
  }
  async function savePolicy() {
    if (!rules || rulesLoading || rulesError || saveInProgress.current) return;
    if (!validRules(rules)) { setNotice('Enter valid daily and regeneration limits.'); return; }
    saveInProgress.current = true;
    setSaving(true);
    try { setRules(await persistRules(rules)); setNotice('Content settings saved for both roles.'); }
    catch (error) {
      if (error.status === 409) setRulesError(error.message);
      else setNotice(error.message);
    } finally {
      saveInProgress.current = false;
      setSaving(false);
    }
  }
  return { tab, setTab, config, setConfig, rules, setRules, notice, setNotice, roleFilter, setRoleFilter, typeFilter,
    setTypeFilter, statusFilter, setStatusFilter, detail, setDetail, logs, update, select, savePrompt, savePolicy,
    configLoading, configError, rulesLoading, rulesError, logsLoading, logsError,
    reloadLogs: () => setLogsAttempt(value => value + 1), saving, selectRules };
}

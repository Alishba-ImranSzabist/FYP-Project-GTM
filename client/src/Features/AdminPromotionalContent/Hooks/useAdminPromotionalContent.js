import { useState } from 'react';
import { roles, types, getConfig, saveConfig, getRules, saveRules, getLogs } from '../Services/adminPromotionalService';
import { validPrompt, validRules } from '../Services/adminPromotionalValidation';
export default function useAdminPromotionalContent() {
const [tab, setTab] = useState(0), [config, setConfig] = useState(() => getConfig(roles[0], types[0])), [rules, setRules] = useState(getRules), [notice, setNotice] = useState(''), [roleFilter, setRoleFilter] = useState('All'), [typeFilter, setTypeFilter] = useState('All'), [statusFilter, setStatusFilter] = useState('All'), [detail, setDetail] = useState(null); const logs = getLogs(); const update = (k, v) => setConfig(c => ({ ...c, [k]: v })); function select(r, t) { setConfig(getConfig(r, t)); setNotice(''); } function savePrompt() { if (!validPrompt(config)) {
    setNotice('Both prompts must contain 1–4000 characters.');
    return;
} try {
    const next = { ...config, version: getConfig(config.role, config.type).version + 1 };
    saveConfig(next);
    setConfig(next);
    setNotice('Demo configuration saved.');
}
catch (e) {
    setNotice(e.message);
} } function savePolicy() { if (!validRules(rules)) {
    setNotice('Daily limit: 1–10000. Regeneration limit: 0–100.');
    return;
} try {
    saveRules({ ...rules, daily: Number(rules.daily), regeneration: Number(rules.regeneration) });
    setNotice('Demo settings saved.');
}
catch (e) {
    setNotice(e.message);
} }
return { tab, setTab, config, setConfig, rules, setRules, notice, setNotice, roleFilter, setRoleFilter, typeFilter, setTypeFilter, statusFilter, setStatusFilter, detail, setDetail, logs, update, select, savePrompt, savePolicy };
}

import { useEffect, useRef, useState } from 'react';
import { validWeights } from '../Services/adminQualificationValidation';
import { defaults } from '../Services/adminQualificationDemo';
import { adminLeadQualificationApi } from '../../LeadQualification/Services/leadQualificationApi.service';

function fromConfig(config) {
  return { Business: config.business || defaults.Business, Service: config.service || defaults.Service,
    enabled: config.enabled ?? true, instructions: config.instructions || '', version: config.version || 1 };
}

export default function useAdminQualification(period = '30') {
  const [settings, setSettings] = useState(defaults);
  const [runs, setRuns] = useState([]);
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const saveInProgress = useRef(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const reload = () => setLoadAttempt(attempt => attempt + 1);
  useEffect(() => {
    let live = true;
    setLoading(true);
    setLoadFailed(false);
    setNotice('');
    Promise.all([adminLeadQualificationApi.config(), adminLeadQualificationApi.logs(Number(period))])
      .then(([config, nextRuns]) => { if (live) { setSettings(fromConfig(config)); setRuns(nextRuns); } })
      .catch((error) => { if (live) { setLoadFailed(true); setNotice(error.message || 'Could not load qualification settings.'); } })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [period, loadAttempt]);
  async function save(next) {
    if (loading || loadFailed || saveInProgress.current) return;
    if (!validWeights(next)) { setNotice('Each role must have five valid weights totaling 100%.'); return; }
    saveInProgress.current = true;
    setSaving(true);
    setNotice('');
    try {
      const config = await adminLeadQualificationApi.saveConfig({
        Business: next.Business, Service: next.Service, enabled: next.enabled,
        instructions: next.instructions || '', expectedVersion: settings.version,
      });
      setSettings(fromConfig(config));
      setNotice('Qualification settings saved.');
    } catch (error) {
      if (error.status === 409) setLoadFailed(true);
      setNotice(error.message || 'Unable to save qualification settings.');
    } finally {
      saveInProgress.current = false;
      setSaving(false);
    }
  }
  return { settings, save, notice, runs, loading, saving, loadFailed, reload };
}

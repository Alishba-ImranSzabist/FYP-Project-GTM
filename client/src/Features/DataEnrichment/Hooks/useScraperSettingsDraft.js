import { useEffect, useState } from "react";

export default function useScraperSettingsDraft(key) {
  const [baseline, setBaseline] = useState(null);
  const [settings, setSettings] = useState({});

  function loadSettings(serverSettings) {
    const revision = JSON.stringify(serverSettings);
    let restored = serverSettings;
    try {
      const draft = JSON.parse(sessionStorage.getItem(key));
      if (draft?.baseline === revision && draft.settings) restored = draft.settings;
    } catch { /* The settings can still be edited without browser storage. */ }
    setBaseline(revision);
    setSettings(restored);
  }

  useEffect(() => {
    if (baseline === null) return;
    try {
      if (JSON.stringify(settings) === baseline) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify({ baseline, settings }));
    } catch { /* Saving to the server remains available. */ }
  }, [key, baseline, settings]);

  return { settings, setSettings, loadSettings, markSaved: (values) => setBaseline(JSON.stringify(values)) };
}

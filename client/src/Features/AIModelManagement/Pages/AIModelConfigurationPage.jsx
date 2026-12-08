import { useEffect, useState } from "react";
import { request } from "../../AIRecommendations/Services/recommendationApi.service";
import { ConfigPanel, FeedbackMessage } from "../components/ConfigControls";
import Button from "../../../Shared_Components/Button";

export default function ActiveModelSettings() {
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState("");
  const [models, setModels] = useState([]);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    request("/ai-recommendations/admin/model")
      .then((data) => {
        if (!active) return;
        setSettings(data);
        setModels(data.models);
      })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [reload]);

  function editModels(next) {
    setModels(next);
    setNotice("");
    setError("");
  }

  function moveModel(index, offset) {
    const next = [...models];
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    editModels(next);
  }

  async function saveModels(event) {
    event.preventDefault();
    const next = models.map(({ id, enabled }) => ({ id: id.trim(), enabled }));
    if (!next.some(({ enabled }) => enabled)) {
      setError("Enable at least one model.");
      return;
    }
    if (new Set(next.map(({ id }) => id)).size !== next.length) {
      setError("Model IDs must be unique.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const data = await request("/ai-recommendations/admin/model", {
        method: "PUT",
        body: { models: next, expectedVersion: settings.version },
      });
      setSettings(data);
      setModels(data.models);
      setNotice("Gemini model settings saved.");
    } catch (err) {
      setError(Object.values(err.fieldErrors ?? {})[0] || err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {error && <FeedbackMessage type="error">{error}</FeedbackMessage>}
      {notice && <p role="status">{notice}</p>}
      {(settings || error) && <ConfigPanel title="Gemini models" description="Automatic tries enabled models from top to bottom. Business users can also choose an enabled model directly.">
        <form className="aimm-gemini-form" onSubmit={saveModels}>
          {models.map(({ id, enabled }, index) => (
            <div className="aimm-gemini-model-row" key={index}>
              <label className="field">
                <span className="field__label">Model {index + 1}</span>
                <input className="field__input" value={id} required maxLength={100} disabled={saving}
                  onChange={(event) => editModels(models.map((model, i) => i === index ? { ...model, id: event.target.value } : model))} />
              </label>
              <label>
                <input type="checkbox" checked={enabled} disabled={saving}
                  onChange={(event) => editModels(models.map((model, i) => i === index ? { ...model, enabled: event.target.checked } : model))} />
                {" "}Enabled
              </label>
              <Button type="button" variant="outline" size="sm" disabled={saving || index === 0}
                onClick={() => moveModel(index, -1)}>Move up</Button>
              <Button type="button" variant="outline" size="sm" disabled={saving || index === models.length - 1}
                onClick={() => moveModel(index, 1)}>Move down</Button>
              <Button type="button" variant="outline" size="sm" disabled={saving || models.length === 1}
                onClick={() => editModels(models.filter((_, i) => i !== index))}>Remove</Button>
            </div>
          ))}
          <div className="aimm-actions">
            <div>
              <Button type="button" variant="outline" size="sm" disabled={saving || models.length >= 5 || !settings}
                onClick={() => editModels([...models, { id: "", enabled: true }])}>Add model</Button>
              <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => {
                setError("");
                setNotice("");
                setSettings(null);
                setModels([]);
                setReload((value) => value + 1);
              }}>Reload settings</Button>
            </div>
            <Button type="submit" variant="accent" size="sm" loading={saving} disabled={saving || !settings}>Save models</Button>
          </div>
        </form>
      </ConfigPanel>}
      <ConfigPanel title="Active runtime" description="Credentials, output limits and timeout are configured on the server.">
        {settings ? (
          <dl className="aimm-runtime-settings">
            <div><dt>Gemini API key</dt><dd>{settings.credentialsConfigured ? "Configured on server" : "Missing"}</dd></div>
            <div>
              <dt>Primary Gemini model</dt>
              <dd>{settings.model}</dd>
            </div>
            <div>
              <dt>Maximum output tokens</dt>
              <dd>{settings.maxOutputTokens.toLocaleString()} per response</dd>
            </div>
            <div>
              <dt>Request timeout</dt>
              <dd>{settings.requestTimeoutMs / 1000} seconds</dd>
            </div>
          </dl>
        ) : !error && <p role="status">Loading model settings...</p>}
      </ConfigPanel>
    </>
  );
}

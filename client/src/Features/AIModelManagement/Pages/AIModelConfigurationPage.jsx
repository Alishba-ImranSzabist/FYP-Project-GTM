import { useEffect, useState } from "react";
import { request } from "../../AIRecommendations/Services/recommendationApi.service";
import { ConfigPanel, FeedbackMessage } from "../components/ConfigControls";
import Button from "../../../Shared_Components/Button";
import useAuth from '../../Auth/Hooks/useAuth';
import { adminAIConfigDraftService } from '../Services/adminAIConfigDraft.service';

export default function ActiveModelSettings() {
  const { user } = useAuth();
  const draftKey = `${user?.id || user?._id}:model-order`;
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
        if (!Array.isArray(data?.models) || !Array.isArray(data?.catalog) || !Number.isSafeInteger(data.version)) throw new Error('Model settings response was incomplete. Please reload.');
        const draft = adminAIConfigDraftService.read(draftKey, {});
        setSettings(data);
        setModels(Array.isArray(draft.models) && draft.version === data.version ? draft.models : data.models);
        if (draft.models && draft.version !== data.version) setError('Model settings changed on the server. Reload settings before editing them again.');
      })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [reload, draftKey]);

  function editModels(next) {
    setModels(next);
    adminAIConfigDraftService.save(draftKey, { version: settings.version, models: next });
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
    const next = models.map(({ id, provider, enabled }) => ({ id, provider, enabled }));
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
      if (!Array.isArray(data?.models) || !Number.isSafeInteger(data.version)) throw new Error('Model settings response was incomplete. Reload settings to confirm the saved configuration.');
      setSettings(data);
      setModels(data.models);
      adminAIConfigDraftService.clear(draftKey);
      setNotice("AI model and fallback settings saved.");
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
      {(settings || error) && <ConfigPanel title="AI models and fallback order" description="This shared model list powers Business AI Recommendations and the Service Lead Qualification model setup. Enabled models appear in both; Business recommendations use this order for automatic fallback.">
        <form className="aimm-gemini-form" onSubmit={saveModels}>
          {models.map(({ id, enabled }, index) => (
            <div className="aimm-gemini-model-row" key={index}>
              <label className="field">
                <span className="field__label">Fallback {index + 1}</span>
                <select className="field__input" value={id} required disabled={saving}
                  onChange={(event) => {
                    const selected = settings.catalog.find((item) => item.id === event.target.value);
                    editModels(models.map((model, i) => i === index ? { ...model, id: selected.id, provider: selected.provider } : model));
                  }}>
                  <option value="" disabled>Select a model</option>
                  {settings?.catalog?.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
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
              <Button type="button" variant="outline" size="sm" disabled={saving || models.length >= settings?.catalog?.length || !settings}
                onClick={() => {
                  const unused = settings.catalog.find((item) => !models.some((model) => model.id === item.id));
                  if (unused) editModels([...models, { id: unused.id, provider: unused.provider, enabled: true }]);
                }}>Add model</Button>
              <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => {
                adminAIConfigDraftService.clear(draftKey);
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
      <ConfigPanel title="Active runtime" description="Provider credentials, output limits and timeout are configured on the server.">
        {settings ? (
          <dl className="aimm-runtime-settings">
            <div><dt>Gemini credentials</dt><dd>{settings.providerCredentials?.gemini ? "Configured on server" : "Missing"}</dd></div>
            <div><dt>OpenAI-compatible API (Qwen)</dt><dd>{settings.providerCredentials?.["openai-compatible"] ? "Configured on server" : "Missing"}</dd></div>
            <div>
              <dt>Primary AI model</dt>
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

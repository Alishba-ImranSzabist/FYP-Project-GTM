import { useCallback, useEffect, useState } from "react";
import { adminAIConfigDraftService } from "../Services/adminAIConfigDraft.service";
import useAuth from '../../Auth/Hooks/useAuth';

/**
 * Keeps non-secret form drafts available while the browser tab session remains
 * open. Never use this hook for API keys, passwords or other credentials.
 */
export default function useSessionDraft(sectionKey, initialValue) {
  const { user } = useAuth();
  const scopedKey = `${user?.id || user?._id}:${sectionKey}`;
  const [values, setValues] = useState(() =>
    adminAIConfigDraftService.read(scopedKey, initialValue)
  );
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    adminAIConfigDraftService.save(scopedKey, values);
  }, [scopedKey, values]);

  const update = useCallback((field, value) => {
    setValues((current) => ({ ...current, [field]: value }));
    setSaved(false);
  }, []);

  const saveDraft = useCallback((nextValues = values) => {
    const success = adminAIConfigDraftService.save(scopedKey, nextValues);
    setSaved(success);
    return success;
  }, [scopedKey, values]);

  const resetDraft = useCallback(() => {
    adminAIConfigDraftService.clear(scopedKey);
    setValues(initialValue);
    setSaved(false);
  }, [scopedKey, initialValue]);

  return { values, setValues, update, saveDraft, resetDraft, saved };
}

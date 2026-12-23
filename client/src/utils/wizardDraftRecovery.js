// A response to an earlier autosave can arrive after the user has typed more.
// Remember the server revision acknowledged by that response with the newer local input.
export function preferLocalDraft(cache, updatedAt) {
  if (!cache) return false;
  const serverTime = new Date(updatedAt || 0).getTime();
  return cache.legacy || cache.savedAt > serverTime ||
    (cache.serverUpdatedAt && cache.serverUpdatedAt === updatedAt && cache.pending === true);
}

export function draftCreationId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => byte.toString(16).padStart(2, '0')).join('');
}

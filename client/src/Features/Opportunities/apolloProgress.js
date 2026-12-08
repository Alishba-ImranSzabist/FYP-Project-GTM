export const isApolloWaiting = (item) => item.websiteLookup?.status === "pending" &&
  ["apollo", "email"].includes(item.websiteLookup.resumeMode);

export function savedApolloProgress(results = []) {
  const progress = { total: 0, completed: 0, failed: 0 };
  for (const item of results) {
    const contact = item.contact;
    if (isApolloWaiting(item)) {
      progress.total += 1;
      continue;
    }
    const state = contact?.apolloLookup?.status;
    const legacyApollo = contact?.personId || /^Apollo\b/.test(contact?.message || "") ||
      [contact?.emailSource, contact?.phoneSource, contact?.nameSource].includes("Apollo");
    if (!state && !legacyApollo) continue;
    progress.total += 1;
    progress.completed += 1;
    if (state === "failed" || (!state && contact.status === "unavailable")) progress.failed += 1;
  }
  return progress.total ? progress : null;
}

import { readStore, storageKey } from '../../LeadQualification/Services/qualificationStore.js';

export function previousPipelineStages(user, leads, campaignId) {
  const entries = readStore(storageKey(user)).pipeline;
  const stages = new Map(entries.filter(entry => !entry.demo).map(entry => [entry.key, entry.stage]));
  return Object.fromEntries(leads.map(({ key, id, runId }) => [key,
    stages.get(JSON.stringify([runId, id])) ?? stages.get(JSON.stringify([campaignId, id]))]));
}

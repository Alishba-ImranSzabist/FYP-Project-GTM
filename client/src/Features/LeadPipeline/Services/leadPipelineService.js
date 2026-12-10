export const STAGES = ['Qualified', 'Contacted', 'Responded', 'Converted', 'Lost'];
export const approvedLeads = pipeline => pipeline.filter(lead => lead.status === 'Qualified' && lead.decision === 'Approved');
export const effectiveStage = (lead, edits) => edits[lead.key] ?? lead.stage ?? 'Qualified';
export function filterLeads(leads, query, stage) {
  const term = query.trim().toLowerCase();
  return leads.filter(lead => [lead.name, lead.campaign, lead.organizationName, lead.location, lead.contact?.email].some(value => String(value ?? '').toLowerCase().includes(term)) && (stage === 'All' || effectiveStage(lead, {}) === stage));
}
export function applyStageChanges(store, edits) {
  return {...store, pipeline: store.pipeline.map(lead => lead.status === 'Qualified' && lead.decision === 'Approved' && STAGES.includes(edits[lead.key]) ? {...lead, stage: edits[lead.key]} : lead)};
}

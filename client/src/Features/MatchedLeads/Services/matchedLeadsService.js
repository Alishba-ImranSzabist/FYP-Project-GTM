import { request } from '../../AIRecommendations/Services/recommendationApi.service';

export const stageDescriptions = {
  Qualified: 'Saved and ready for outreach.',
  Contacted: 'You sent the first message or made the first call.',
  Responded: 'The lead replied to your outreach.',
  Converted: 'The lead agreed to become a client, book the service, or start a project.',
  Lost: 'The opportunity closed without becoming a client.',
};
export const STAGES = Object.keys(stageDescriptions);
export const effectiveStage = (lead, edits) => edits[lead.key] ?? lead.stage ?? 'Qualified';
export function filterLeads(leads, query, stage, edits) {
  const term = query.trim().toLowerCase();
  return leads.filter(lead => [lead.name, lead.organizationName, lead.location, lead.contact?.email, lead.sourceDetails?.email]
    .some(value => String(value ?? '').toLowerCase().includes(term)) && (stage === 'All' || effectiveStage(lead, edits) === stage));
}

function createPipelineApi(path, contextList) {
  const base = `/lead-qualification/${path}`;
  return {
    contexts: async () => (await request(`${base}/${contextList}`))[contextList],
    leads: async (contextId) => (await request(`${base}/${encodeURIComponent(contextId)}`)).leads,
    decide: async (contextId, body) => (await request(`${base}/${encodeURIComponent(contextId)}/selection`, { method: 'PATCH', body })).leads,
  };
}

export const matchedLeadsApi = createPipelineApi('matched-leads', 'services');
export const businessPipelineApi = createPipelineApi('lead-pipeline', 'campaigns');

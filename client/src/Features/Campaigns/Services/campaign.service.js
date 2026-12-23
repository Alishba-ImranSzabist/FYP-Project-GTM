import { wizardRequest as request, validRecord, validPage } from '../../../utils/wizardRequest';
export { ApiError } from '../../AIRecommendations/Services/recommendationApi.service.js';

const checkRecord = record => validRecord(record, ['draft', 'active', 'completed']) && Array.isArray(record.targetLocations);
const checkOne = data => checkRecord(data?.campaign);
const checkList = data => validPage(data, 'campaigns', checkRecord) && ['all', 'draft', 'active', 'completed'].every(key => Number.isSafeInteger(data.counts?.[key]) && data.counts[key] >= 0);

export const campaignService = {
  list: ({ status = "all", page = 1, limit = 20 } = {}) => {
    const query = new URLSearchParams({ page, limit });
    if (status !== "all") query.set("status", status);
    return request(`/campaigns?${query}`, { validate: checkList });
  },
  get: id => request(`/campaigns/${id}`, { validate: checkOne }),
  create: async payload => {
    const result = await request('/campaigns', { method: 'POST', body: payload, validate: checkOne });
    if (!result.reused) return result;
    const { creationId, ...changes } = payload;
    return campaignService.update(result.campaign.id, changes);
  },
  update: (id, payload) => request(`/campaigns/${id}`, { method: 'PATCH', body: payload, validate: checkOne }),
  remove: id => request(`/campaigns/${id}`, { method: 'DELETE', validate: data => data === null }),
  duplicate: id => request(`/campaigns/${id}/duplicate`, { method: 'POST', validate: checkOne }),
};

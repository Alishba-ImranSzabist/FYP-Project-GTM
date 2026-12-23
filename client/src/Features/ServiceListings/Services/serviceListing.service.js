import { wizardRequest as request, validRecord, validPage } from '../../../utils/wizardRequest';
export { ApiError } from '../../AIRecommendations/Services/recommendationApi.service.js';

const checkRecord = record => validRecord(record, ['draft', 'active', 'paused']) && Array.isArray(record.keywords) && record.stats && Number.isFinite(record.stats.newMatches) && Number.isFinite(record.stats.savedMatches);
const checkOne = data => checkRecord(data?.service);
const checkList = data => validPage(data, 'services', checkRecord);

export const serviceListingService = {
  list: ({ page = 1, limit = 20 } = {}) => request(`/service-listings?${new URLSearchParams({ page, limit })}`, { validate: checkList }),
  recentDraft: () => request("/service-listings/draft/recent", { validate: data => data?.service === null || checkOne(data) }),
  get: id => request(`/service-listings/${id}`, { validate: checkOne }),
  create: async payload => {
    const result = await request('/service-listings', { method: 'POST', body: payload, validate: checkOne });
    if (!result.reused) return result;
    const { creationId, ...changes } = payload;
    return serviceListingService.update(result.service.id, changes);
  },
  update: (id, payload) => request(`/service-listings/${id}`, { method: 'PATCH', body: payload, validate: checkOne }),
  setStatus: (id, status) => request(`/service-listings/${id}/status`, { method: "PATCH", body: { status }, validate: checkOne }),
  remove: id => request(`/service-listings/${id}`, { method: 'DELETE', validate: data => data === null }),
  duplicate: id => request(`/service-listings/${id}/duplicate`, { method: 'POST', validate: checkOne }),
};

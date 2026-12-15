import { request } from '../../AIRecommendations/Services/recommendationApi.service';
export const fetchDashboard = days => request(`/dashboard?days=${days}`);

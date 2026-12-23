import { ApiError, request } from '../../AIRecommendations/Services/recommendationApi.service';

export const DASHBOARD_RANGES = [7, 30, 90];
const isCount = value => Number.isSafeInteger(value) && value >= 0;
const countList = (list, length) => Array.isArray(list) && list.length === length && list.every(isCount);

function validDashboard(data, role) {
  if (!data || !countList(data.stats, 3) || !countList(data.distribution, 2) ||
      !Array.isArray(data.activity) || data.activity.length !== 2 ||
      !data.activity.every(series => countList(series, 12))) return false;
  if (role !== 'admin') return isCount(data.pending) && isCount(data.drafts);
  return Array.isArray(data.usage) && data.usage.length === 4 && data.usage.every(row =>
    row && isCount(row.requests) && (row.success === null ||
      (isCount(row.success) && row.success <= 100)));
}

export async function fetchDashboard(days, role, signal) {
  if (!DASHBOARD_RANGES.includes(days)) throw new ApiError('Choose a valid dashboard date range.');
  const timeout = AbortSignal.timeout(20000);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const data = await request(`/dashboard?days=${days}`, { signal: requestSignal });
    if (!validDashboard(data, role)) throw new ApiError('Dashboard data is incomplete. Please retry.');
    return data;
  } catch (error) {
    if (timeout.aborted) throw new ApiError('Dashboard loading timed out. Please retry.');
    throw error;
  }
}

import { ApiError } from '../Features/AIRecommendations/Services/recommendationApi.service.js';

const API_URL = (import.meta.env?.VITE_API_URL || '/api').replace(/\/+$/, '');

export async function wizardRequest(path, { method = 'GET', body, validate = () => true, timeoutMs = 20000 } = {}) {
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const response = await fetch(`${API_URL}${path}`, {
      method, credentials: 'include', signal,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await response.json().catch(() => null);
    if (signal.aborted) throw new ApiError('The request timed out. Please try again.');
    if (!response.ok || json?.success === false) {
      throw new ApiError(json?.message || 'Something went wrong. Please try again.', { status: response.status, fieldErrors: json?.errors || {} });
    }
    if (json?.success !== true || !Object.hasOwn(json, 'data') || !validate(json.data)) {
      throw new ApiError('The server returned an incomplete response. Please try again.');
    }
    return json.data;
  } catch (error) {
    if (signal.aborted) throw new ApiError('The request timed out. Please try again.');
    if (error instanceof ApiError) throw error;
    throw new ApiError('Cannot reach the server. Please check your connection and try again.');
  }
}

export const validRecord = (record, statuses) => Boolean(record && /^[a-f\d]{24}$/i.test(record.id) && statuses.includes(record.status) && typeof record.name === 'string');
export const validPage = (data, field, checkRecord) => Boolean(data && Array.isArray(data[field]) && data[field].every(checkRecord) &&
  ['total', 'page', 'pages'].every(key => Number.isSafeInteger(data[key]) && data[key] >= (key === 'page' ? 1 : 0)));

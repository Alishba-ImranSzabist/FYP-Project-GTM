import { ApiError } from '../../AIRecommendations/Services/recommendationApi.service';

const path = '/promotional-content';
const apiUrl = (import.meta.env.VITE_API_URL || '/api').replace(/\/+$/, '');
export const businessContentTypes = ['Advertisement', 'Post', 'Story', 'Reel'];

async function request(endpoint, { method = 'GET', body, timeout = 20000 } = {}) {
  const signal = AbortSignal.timeout(timeout);
  try {
    const response = await fetch(`${apiUrl}${endpoint}`, {
      method, credentials: 'include', signal,
      ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    const json = await response.json().catch(error => {
      if (error instanceof SyntaxError) return null;
      throw error;
    });
    if (!response.ok || json?.success === false) {
      throw new ApiError(json?.message || `Request failed (HTTP ${response.status}). Try again.`, {
        status: response.status, fieldErrors: json?.errors,
      });
    }
    if (!json) throw new ApiError('The server returned an invalid response. Check saved history before retrying.', { status: 0 });
    return json.data;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (signal.aborted) throw new ApiError('The server request timed out. Check saved history before retrying.', { status: 0 });
    throw new ApiError('Cannot reach the server. Check your connection and retry.', { status: 0 });
  }
}

export const businessPromoService = {
  history: () => request(path),
  content: (id) => request(`${path}/${encodeURIComponent(id)}`),
  generationStatus: (requestId) => request(`${path}/requests/${encodeURIComponent(requestId)}`),
  prompt: (body) => request(`${path}/prompt`, { method: 'POST', body, timeout: 300000 }),
  generate: (body) => request(path, { method: 'POST', body, timeout: 300000 }),
  generateImage: (id) => request(`${path}/${id}/image`, { method: 'POST', body: {}, timeout: 180000 }),
  generateReel: (id) => request(`${path}/${id}/reel`, { method: 'POST', body: {}, timeout: 900000 }),
  async video(id) {
    const signal = AbortSignal.timeout(45000);
    try {
      const response = await fetch(`${apiUrl}${path}/${id}/reel`, { credentials: 'include', signal });
      if (!response.ok || !response.headers.get('content-type')?.startsWith('video/mp4')) {
        throw new Error('The saved Reel could not be loaded. Retry the preview.');
      }
      return await response.blob();
    } catch (error) {
      if (signal.aborted) throw new Error('Loading the saved Reel timed out. Retry the preview.');
      throw error;
    }
  },
  save: (id, body) => request(`${path}/${id}`, { method: 'PATCH', body }),
  downloaded: (id) => request(`${path}/${id}/download`, { method: 'POST' }),
  async image(id) {
    const signal = AbortSignal.timeout(20000);
    try {
      const response = await fetch(`${apiUrl}${path}/${id}/image`, { credentials: 'include', signal });
      if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) {
        throw new Error('The generated image could not be loaded. Retry the preview.');
      }
      return await response.blob();
    } catch (error) {
      if (signal.aborted) throw new Error('Loading the saved image timed out. Retry the preview.');
      throw error;
    }
  },
  config: (type, role = 'business') => request(`${path}/admin/config/${role}/${type}`),
  saveConfig: (type, body, role = 'business') => request(`${path}/admin/config/${role}/${type}`, { method: 'PUT', body }),
  policy: () => request(`${path}/admin/policy`),
  savePolicy: (body) => request(`${path}/admin/policy`, { method: 'PUT', body }),
  logs: () => request(`${path}/admin/logs`),
};

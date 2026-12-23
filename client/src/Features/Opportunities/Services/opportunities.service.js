import { wizardRequest as request } from '../../../utils/wizardRequest';

const validRun = run => run && typeof run.id === 'string' && typeof run.serviceId === 'string' &&
  ['starting', 'running', 'completed', 'failed', 'cancelled'].includes(run.status) && Array.isArray(run.results);
const runResponse = data => validRun(data?.run);
const latestResponse = data => data && (data.run === null || validRun(data.run));
const contactResponse = data => Boolean(data?.result && typeof data.result.id === 'string');

export const opportunitiesService = {
  async savedHistory(page) {
    return request(`/opportunities/saved?page=${page}`, { validate: data => data && Array.isArray(data.scans) && typeof data.hasMore === "boolean" });
  },
  async savedRun(runId) {
    const data = await request(`/opportunities/saved/${encodeURIComponent(runId)}`, { validate: runResponse });
    return data.run;
  },
  async removeSavedRun(runId) {
    const data = await request(`/opportunities/saved/${encodeURIComponent(runId)}`, { method: "DELETE", validate: runResponse });
    return data.run;
  },
  async list() {
    const data = await request("/opportunities/runs/latest", { validate: latestResponse, timeoutMs: 90000 });
    return data.run?.results || [];
  },
  async config() {
    const data = await request("/opportunities/config", { validate: data => data && Array.isArray(data.actors) && typeof data.apifyConfigured === "boolean" });
    return data;
  },
  async saveSettings(settings) {
    return request("/opportunities/config", { method: "PUT", body: settings });
  },
  async latest(serviceId) {
    const query = serviceId ? `?${new URLSearchParams({ serviceId })}` : "";
    const data = await request(`/opportunities/runs/latest${query}`, { validate: latestResponse, timeoutMs: 90000 });
    return data.run;
  },
  async start(serviceId, maxRecords) {
    const data = await request("/opportunities/runs", { method: "POST", body: { serviceId, maxRecords }, validate: runResponse, timeoutMs: 90000 });
    return data.run;
  },
  async getRun(runId) {
    const data = await request(`/opportunities/runs/${encodeURIComponent(runId)}`, { validate: runResponse, timeoutMs: 90000 });
    return data.run;
  },
  async cancelRun(runId) {
    const data = await request(`/opportunities/runs/${encodeURIComponent(runId)}/cancel`, { method: "POST", validate: runResponse, timeoutMs: 90000 });
    return data.run;
  },
  async setSaved(runId, resultId, saved) {
    return request(`/opportunities/runs/${encodeURIComponent(runId)}/results/${encodeURIComponent(resultId)}`, {
      method: "PATCH",
      body: { saved }, validate: runResponse,
    });
  },
  async saveSelected(runId, resultIds) {
    return request(`/opportunities/runs/${encodeURIComponent(runId)}/results`, {
      method: "PATCH",
      body: { resultIds }, validate: runResponse,
    });
  },
  async findContact(runId, resultId, identity, mode = "email", personName, apolloOptions) {
    const data = await request(
      `/opportunities/runs/${encodeURIComponent(runId)}/results/${encodeURIComponent(resultId)}/contact`,
      {
        method: "POST", validate: contactResponse, timeoutMs: 180000,
        body: identity || personName || apolloOptions || mode !== "email"
          ? { ...(identity && { identity }), ...(personName && { personName }), ...(apolloOptions && { apolloOptions }), mode }
          : undefined,
      },
    );
    return data.result;
  },
};

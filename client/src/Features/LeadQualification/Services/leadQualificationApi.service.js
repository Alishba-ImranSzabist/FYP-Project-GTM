import { request } from "../../AIRecommendations/Services/recommendationApi.service";

export const leadQualificationApi = {
  history: async () => (await request("/lead-qualification/history")).runs,
  run: async (body) => (await request("/lead-qualification/runs", { method: "POST", body, signal: AbortSignal.timeout(25000) })).run,
  requestStatus: async (id) => (await request(`/lead-qualification/requests/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(8000) })).run,
  deleteRun: async (runId) => request(`/lead-qualification/runs/${encodeURIComponent(runId)}`, { method: "DELETE" }),
  decide: async (runId, leadId, decision) => (await request(
    `/lead-qualification/runs/${encodeURIComponent(runId)}/leads/${encodeURIComponent(leadId)}/decision`,
    { method: "PATCH", body: { decision } },
  )).run,
};

export const adminLeadQualificationApi = {
  config: async () => (await request("/lead-qualification/admin/config")).config,
  saveConfig: async (body) => (await request("/lead-qualification/admin/config", { method: "PUT", body })).config,
  logs: async (days = 30) => (await request(`/lead-qualification/admin/logs?days=${days}`)).runs,
};

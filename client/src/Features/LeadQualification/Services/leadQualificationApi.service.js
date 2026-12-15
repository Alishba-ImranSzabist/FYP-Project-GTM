import { request } from "../../AIRecommendations/Services/recommendationApi.service";

export const leadQualificationApi = {
  history: async () => (await request("/lead-qualification/history")).runs,
  run: async (body) => (await request("/lead-qualification/runs", { method: "POST", body })).run,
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

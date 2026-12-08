const API_URL = import.meta.env.VITE_API_URL || "/api";

async function request(path, { method = "GET", body } = {}) {
  let response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      credentials: "include",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error("Cannot reach the server. Check your connection and try again.");
  }

  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(json.message || "Opportunity discovery request failed.");
  return json.data;
}

export const opportunitiesService = {
  async savedHistory(page) {
    return request(`/opportunities/saved?page=${page}`);
  },
  async savedRun(runId) {
    const data = await request(`/opportunities/saved/${encodeURIComponent(runId)}`);
    return data.run;
  },
  async removeSavedRun(runId) {
    const data = await request(`/opportunities/saved/${encodeURIComponent(runId)}`, { method: "DELETE" });
    return data.run;
  },
  async list() {
    const data = await request("/opportunities/runs/latest");
    return data.run?.results || [];
  },
  async config() {
    const data = await request("/opportunities/config");
    return data;
  },
  async saveSettings(settings) {
    return request("/opportunities/config", { method: "PUT", body: settings });
  },
  async latest(serviceId) {
    const query = serviceId ? `?${new URLSearchParams({ serviceId })}` : "";
    const data = await request(`/opportunities/runs/latest${query}`);
    return data.run;
  },
  async start(serviceId, maxRecords) {
    const data = await request("/opportunities/runs", { method: "POST", body: { serviceId, maxRecords } });
    return data.run;
  },
  async getRun(runId) {
    const data = await request(`/opportunities/runs/${encodeURIComponent(runId)}`);
    return data.run;
  },
  async setSaved(runId, resultId, saved) {
    return request(`/opportunities/runs/${encodeURIComponent(runId)}/results/${encodeURIComponent(resultId)}`, {
      method: "PATCH",
      body: { saved },
    });
  },
  async saveSelected(runId, resultIds) {
    return request(`/opportunities/runs/${encodeURIComponent(runId)}/results`, {
      method: "PATCH",
      body: { resultIds },
    });
  },
  async findContact(runId, resultId, identity, mode = "email", personName, apolloOptions) {
    const data = await request(
      `/opportunities/runs/${encodeURIComponent(runId)}/results/${encodeURIComponent(resultId)}/contact`,
      {
        method: "POST",
        body: identity || personName || apolloOptions || mode !== "email"
          ? { ...(identity && { identity }), ...(personName && { personName }), ...(apolloOptions && { apolloOptions }), mode }
          : undefined,
      },
    );
    return data.result;
  },
};

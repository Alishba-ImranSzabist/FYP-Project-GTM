import { wizardRequest as request } from '../../../utils/wizardRequest';
const validJob = job => job && typeof job.id === 'string' && ['starting', 'running', 'completed', 'failed', 'cancelled'].includes(job.status);
const validRun = data => data && Array.isArray(data.leads) && validJob(data.job);
const validLatest = data => data && Array.isArray(data.leads) && (data.job === null || validJob(data.job));
const historyShape = data => data && Array.isArray(data.scans) && typeof data.hasMore === 'boolean';

import { downloadCsv } from "../../../utils/downloadCsv";
import { businessPhones } from "../businessPhones";

export const businessHistoryService = {
  async savedHistory(page) {
    const { scans, hasMore } = await request(`/data-enrichment/saved?page=${page}`, { validate: historyShape });
    return { hasMore, scans: scans.map((scan) => ({ ...scan, service: { name: scan.title } })) };
  },
  async savedRun(id) {
    const { title, createdAt, leads } = await request(`/data-enrichment/saved/${encodeURIComponent(id)}`, { validate: data => data && typeof data.title === "string" && Array.isArray(data.leads) });
    return {
      service: { name: title }, createdAt,
      results: leads.map((lead) => ({
        id: lead._id,
        name: lead.name,
        organizationName: lead.apollo?.company || lead.company || lead.name,
        location: lead.location,
        companyWebsite: lead.website,
        sourceUrl: lead.profileUrl,
        phones: businessPhones(lead),
        sourceDetails: { email: lead.sourceEmail, phone: lead.sourcePhone, emailSource: "Public source", phoneSource: "Public source" },
        contact: { ...lead.apollo, emailSource: lead.apollo?.emailSource || "Apollo", phoneSource: "Apollo" },
      })),
    };
  },
  removeSavedRun: (id) => request(`/data-enrichment/saved/${encodeURIComponent(id)}`, { method: "DELETE" }),
};

export const dataEnrichmentService = {
  startRun: (body) => request("/data-enrichment/runs", { method: "POST", body, validate: data => validJob(data?.job) }),
  latestRun: () => request("/data-enrichment/runs/latest", { validate: validLatest }),
  getRun: (id) => request("/data-enrichment/runs/" + encodeURIComponent(id), { validate: validRun, timeoutMs: 90000 }),
  cancelRun: (id) => request(`/data-enrichment/runs/${encodeURIComponent(id)}/cancel`, { method: "POST", validate: validRun, timeoutMs: 90000 }),
  retrySource: (id, source) => request("/data-enrichment/runs/" + encodeURIComponent(id) + "/retry", {
    method: "POST", body: { source }, validate: data => validJob(data?.job), timeoutMs: 90000,
  }),
  saveLeads: (id, selectedIds) => selectedIds?.length ? request("/data-enrichment/runs/" + encodeURIComponent(id) + "/save", {
    method: "POST", body: { selectedIds }, validate: validRun, timeoutMs: 90000,
  }) : Promise.reject(new Error("Select at least one result to save.")),
  enrich: (id, ids, options) => request(`/data-enrichment/runs/${encodeURIComponent(id)}/enrich`, {
    method: "POST", body: { ids, options }, validate: validRun, timeoutMs: 180000,
  }),
  emailLookup: (id, leadId, mode) => request(`/data-enrichment/runs/${encodeURIComponent(id)}/email-lookup`, {
    method: "POST", body: { leadId, mode }, validate: validRun, timeoutMs: 180000,
  }),
  saveSettings: (body) => request("/data-enrichment/sources", { method: "PUT", body }),
  sources: () => request("/data-enrichment/sources", { validate: data => data && data.sources && typeof data.apolloConfigured === "boolean" }),

  exportLeadsCsv(leads) {
    downloadCsv("gtm-business-leads.csv",
      ["Record", "Address", "Website", "Source", "Source URL", "Status", "Contact", "Job title", "Company", "Email", "Email verification", "Office phone", "Phone source", "Post excerpt", "Direct phone", "Direct phone source", "Direct phone status"],
      leads.map((lead) => {
        const phones = businessPhones(lead);
        const office = phones.filter(({ type }) => type !== "direct");
        const direct = phones.filter(({ type }) => type === "direct");
        return [lead.name, lead.location, lead.website, lead.source, lead.profileUrl, lead.status, lead.apollo?.name,
          lead.apollo?.title || lead.jobTitle, lead.apollo?.company || lead.company,
          lead.apollo?.email || lead.sourceEmail, lead.apollo?.email ? [lead.apollo.emailSource || "Apollo", lead.apollo.emailStatus || "verified"].join(" · ") : lead.sourceEmail ? "Public source; not verified" : "",
          office.map(({ number }) => number).join("; "), office.map(({ source }) => source).join("; "),
          lead.postContent, direct.map(({ number }) => number).join("; "),
          direct.map(({ source }) => source).join("; "), direct.map(({ status }) => status || "").join("; ")];
      })
    );
  },
};

import { ApiError } from "../../utils/ApiError.js";
import { Campaign } from "../campaigns/campaign.model.js";
import { DataCollectionJob, Lead } from "../dataEnrichment/dataEnrichment.models.js";
import { OpportunityScan } from "../opportunities/opportunity.models.js";
import { ServiceListing } from "../serviceListings/serviceListing.model.js";
import { AIRecommendation } from "../aiRecommendations/models/aiRecommendation.model.js";
import { getGeminiModels } from "../aiRecommendations/services/admin/geminiModels.service.js";
import { getOrCreateRecommendationConfig } from "../aiRecommendations/services/admin/recommendationConfig.service.js";
import { generateWithSelectedProvider, selectGeminiModels } from "../aiRecommendations/services/providers/aiProvider.service.js";
import { parseJsonObject } from "../aiRecommendations/services/recommendationOutput.service.js";
import { LeadQualificationConfig, qualificationRunModel } from "./leadQualification.models.js";
import { QUALIFIED_MIN_SCORE, qualificationStatus } from "./qualificationPolicy.js";
import { emailContactKey, verifyLeadContacts } from "./contactVerification.service.js";

const criteriaLabels = {
  Business: ["Campaign fit", "Audience fit", "Purchase intent", "Location relevance", "Contact completeness"],
  Service: ["Service fit", "Client fit", "Service demand", "Location relevance", "Contact completeness"],
};
const leaseMs = 45000;
const interruptedMessage = "Qualification was interrupted. Your selection is saved. Start a new qualification when ready.";

async function expireInterruptedRuns(Run, userId) {
  await Run.updateMany({ userId, status: "running", leaseUntil: { $lte: new Date() } }, {
    $set: { status: "failed", errorMessage: interruptedMessage }, $unset: { leaseUntil: 1 },
  });
}
const verifiedEmail = (email, status) => Boolean(email && ["verified", "deliverable"].includes(String(status || "").toLowerCase()));
const verifiedPhone = (number, source, status) => Boolean(number && (
  source === "Apollo" || ["verified", "valid", "active", "connected", "mobile", "work direct"].includes(String(status || "").toLowerCase())
));

function redactClaimedEmails(value, claimedEmails) {
  if (typeof value === "string") return claimedEmails.has(value.trim().toLowerCase()) ? "[withheld by email provider request]" : value;
  if (Array.isArray(value)) return value.map((item) => redactClaimedEmails(item, claimedEmails));
  if (!value || typeof value !== "object") return value;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactClaimedEmails(item, claimedEmails)]));
}

async function mapWithConcurrency(items, concurrency, worker) {
  let cursor = 0;
  let failure;
  const output = new Array(items.length);
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (!failure) {
      const index = cursor++;
      if (index >= items.length) return;
      try { output[index] = await worker(items[index]); } catch (error) { failure ||= error; }
    }
  }));
  if (failure) throw failure;
  return output;
}
export async function getQualificationConfig() {
  return LeadQualificationConfig.findOneAndUpdate({ key: "default" }, { $setOnInsert: { key: "default" } }, {
    upsert: true, returnDocument: "after", setDefaultsOnInsert: true,
  }).lean();
}

export async function saveQualificationConfig(adminId, input) {
  const current = await getQualificationConfig();
  if (input.expectedVersion !== undefined && input.expectedVersion !== current.version) {
    throw ApiError.conflict("Qualification settings changed. Reload them before saving.");
  }
  const updated = await LeadQualificationConfig.findOneAndUpdate({ _id: current._id, version: current.version }, {
    $set: { business: input.Business, service: input.Service, enabled: input.enabled, instructions: input.instructions, updatedBy: adminId },
    $inc: { version: 1 },
  }, { returnDocument: "after", runValidators: true }).lean();
  if (!updated) throw ApiError.conflict("Qualification settings changed. Reload them before saving.");
  return updated;
}

function contactState(role, lead, contactVerification) {
  let emails = [], phones = [];
  if (role === "Business") {
    const contact = lead.apollo || {};
    emails = [
      { email: contact.email, status: contact.emailStatus || (contact.emailSource === "Apollo" ? "verified" : "") },
      { email: contact.emailCandidate, status: "candidate" },
      { email: lead.sourceEmail, status: lead.sourceEmailStatus || "" },
    ];
    phones = [
      ...(contact.mobile ? [{ number: contact.mobile, source: contact.mobileSource, status: contact.mobileStatus }] : []),
      ...(contact.apolloDirectPhones || []).map((phone) => ({ number: phone.number, source: "Apollo", status: phone.status })),
    ];
  } else {
    emails = [
      { email: lead.contact?.email, status: lead.contact?.emailStatus || (lead.contact?.emailSource === "Apollo" ? "verified" : "") },
      { email: lead.contact?.emailCandidate, status: "candidate" },
      { email: lead.sourceDetails?.email, status: lead.sourceDetails?.emailStatus || "" },
    ];
    phones = [
      ...(lead.contact?.mobile ? [{ number: lead.contact.mobile, source: lead.contact.mobileSource, status: lead.contact.mobileStatus }] : []),
      ...(lead.contact?.phone ? [{ number: lead.contact.phone, source: lead.contact.phoneSource, status: lead.contact.phoneStatus }] : []),
      ...(lead.sourceDetails?.phone ? [{ number: lead.sourceDetails.phone, source: lead.sourceDetails.phoneSource, status: lead.sourceDetails.phoneStatus }] : []),
    ];
  }
  const providerEmails = contactVerification.emails || [];
  const emailStatusFor = (email) => providerEmails.find((item) => item.emailKey === emailContactKey(email) ||
    (item.email && String(item.email).trim().toLowerCase() === String(email).trim().toLowerCase()))?.status;
  const hasEmail = emails.some(({ email, status }) => {
    if (!email) return false;
    const external = emailStatusFor(email);
    if (external === "valid") return true;
    if (["invalid", "accept_all", "mailbox_unconfirmed", "webmail", "disposable", "do_not_mail", "claimed_email", "unknown"].includes(external)) return false;
    return verifiedEmail(email, status);
  });
  const hasPhone = phones.some(({ number, source, status }) => verifiedPhone(number, source, status));
  const whatsappAvailable = (contactVerification.phones || []).some((item) => item.status === "registered");
  const contactReadiness = hasEmail && hasPhone ? "Both verified"
    : hasEmail && whatsappAvailable ? "Email and WhatsApp"
      : hasEmail ? "Verified email"
        : hasPhone && whatsappAvailable ? "Verified phone and WhatsApp"
          : hasPhone ? "Verified phone"
            : whatsappAvailable ? "WhatsApp available" : "Needs contact details";
  return { contactReadiness, verifiedWorkEmail: hasEmail, verifiedPhone: hasPhone, whatsappAvailable };
}

function mapLead(role, lead) {
  if (role === "Business") {
    const contact = lead.apollo || {};
    const phones = [
      ...(lead.sourcePhone ? [{ number: lead.sourcePhone, source: lead.sourcePhoneLabel || "Public business listing", type: "office" }] : []),
      ...(contact.phone ? [{ number: contact.phone, source: contact.phoneSource || "Apollo", type: "office" }] : []),
      ...(contact.mobile ? [{ number: contact.mobile, source: contact.mobileSource || "FullEnrich", type: "direct", status: contact.mobileStatus }] : []),
      ...(contact.apolloDirectPhones || []).map(({ number, status }) => ({ number, source: "Apollo", type: "direct", status })),
    ];
    return { id: String(lead._id), name: contact.name || lead.name, organizationName: contact.company || lead.company || lead.name,
      location: lead.location || "", companyWebsite: lead.website || "", sourceUrl: lead.profileUrl || "", contact,
      sourceDetails: { email: lead.sourceEmail, phone: lead.sourcePhone, emailSource: "Public source" }, phones };
  }
  const source = lead.sourceDetails || {};
  const contact = lead.contact || {};
  return { id: String(lead.id), name: source.personName || contact.name || lead.name,
    organizationName: source.organizationName || lead.organizationName || "", location: lead.location || "",
    companyWebsite: lead.companyWebsite || "", sourceUrl: lead.sourceUrl || "", contact,
    sourceDetails: source, phones: [
      ...(source.phone ? [{ number: source.phone, source: source.phoneSource || "Public listing", type: "office" }] : []),
      ...(contact.phone ? [{ number: contact.phone, source: contact.phoneSource || "Apollo", type: "office" }] : []),
      ...(contact.mobile ? [{ number: contact.mobile, source: contact.mobileSource || "FullEnrich", type: "direct", status: contact.mobileStatus }] : []),
    ] };
}

function contextPrompt(role, campaignOrService, recommendation, admin, lead, style) {
  const labels = criteriaLabels[role];
  const styleGuidance = style === "conservative" ? "Use cautious ratings and require direct evidence for high scores."
    : style === "creative" ? "Consider relevant adjacent opportunities, while clearly separating evidence from hypotheses."
      : "Balance direct evidence with reasonable fit; label assumptions as unknown.";
  const emailRules = "Count a valid mailbox result from the email verifier as verified. Use an explicit source status of verified or deliverable only when the verifier has no verdict. Treat accept_all and mailbox_unconfirmed as unconfirmed mailboxes. Invalid, disposable, do_not_mail, unknown, candidate, and guessed emails are not verified. An unverified mailbox alone does not disqualify a lead.";
  const whatsappRules = "Use contactVerification.phones[].status for WhatsApp availability. Registered means an account was detected. Not_registered means no account was detected for that number. Any other status leaves WhatsApp availability unknown. A WhatsApp result does not verify identity or ordinary call or SMS availability.";
  return {
    systemPrompt: `You qualify one prospective lead for a ${role.toLowerCase()} workspace. Use only evidence present in the supplied context; do not infer facts from missing fields. Each evidence string must cite a supplied field or say "No evidence provided." A lead can still have strong fit with no contact details. Do not treat a social profile or post alone as proof of buying intent. ${emailRules} ${whatsappRules} Unknown provider results stay unknown, and missing contact details do not automatically disqualify a strong-fit lead. ${styleGuidance} Return only valid JSON with keys: criteria (array of exactly five objects {criterion, rating, evidence}; criterion must use these exact labels: ${labels.join(" | ")}; rating integer 0-100), rationale (short string). Ratings represent evidence strength for that criterion, not probability of conversion.`,
    userPrompt: JSON.stringify({ role, campaignOrService, approvedCampaignRecommendation: recommendation || null,
      qualificationPolicy: { weights: role === "Business" ? admin.business : admin.service, instructions: admin.instructions,
        doNotRejectForMissingContact: true,
        contactRules: `${emailRules} Treat unknown, pending, skipped and not_configured as unknown, not as false. ${whatsappRules} Missing or unverified contact does not automatically disqualify a strong-fit lead.` }, lead }, null, 2),
  };
}

function validateAssessment(text) {
  const parsed = parseJsonObject(text);
  if (!Array.isArray(parsed.criteria) || parsed.criteria.length !== 5 || typeof parsed.rationale !== "string") {
    throw new ApiError(502, "The AI model returned an incomplete lead assessment.");
  }
  if (parsed.criteria.some((item) => !item || !Number.isInteger(item.rating) || item.rating < 0 || item.rating > 100 ||
    typeof item.criterion !== "string" || typeof item.evidence !== "string" || !item.evidence.trim())) {
    throw new ApiError(502, "The AI model returned invalid lead score details.");
  }
  return parsed;
}

async function loadContext(userId, role, runId) {
  if (role === "Business") {
    const job = await DataCollectionJob.findOne({ _id: runId, userId, status: { $in: ["completed", "cancelled", "failed"] }, hiddenFromSavedHistory: { $ne: true } }).lean();
    if (!job) throw ApiError.notFound("Saved business collection not found.");
    const campaign = await Campaign.findOne({ _id: job.campaignId, userId }).lean();
    if (!campaign) throw ApiError.notFound("Campaign for this collection was not found.");
    const recommendation = await AIRecommendation.findOne({ userId, campaignId: job.campaignId, status: "approved", hiddenFromHistoryAt: null }).sort({ createdAt: -1 }).lean();
    if (!recommendation) throw ApiError.conflict("Approve and save the campaign AI recommendation before qualifying its leads.");
    return { runId: job._id, contextId: campaign._id, title: campaign.name || job.keyword || "Business campaign", context: campaign, recommendation };
  }
  const scan = await OpportunityScan.findOne({ _id: runId, userId, status: { $in: ["completed", "cancelled"] } }).lean();
  if (!scan || !scan.results.some((item) => item.saved)) throw ApiError.notFound("Saved completed service opportunity scan not found.");
  const service = await ServiceListing.findOne({ _id: scan.serviceId, userId }).lean();
  if (!service) throw ApiError.notFound("Service setup for this opportunity scan was not found.");
  return { runId: scan._id, contextId: scan.serviceId, title: scan.service?.name || service.name || "Service opportunities",
    context: { serviceSetup: service, opportunityScanSetup: scan.service }, recommendation: null, scan };
}

export async function createQualificationRun(userId, role, input) {
  const Run = qualificationRunModel(role);
  const startedAt = Date.now();
  if (!/^[a-f\d]{24}$/i.test(input.runId)) throw ApiError.badRequest("Choose a valid saved history item.");
  if (!input.leadIds.length || input.leadIds.length > 100) throw ApiError.badRequest("Select between 1 and 100 leads per qualification run.");
  if (role === "Business" && input.leadIds.some(id => !/^[a-f\d]{24}$/i.test(id))) throw ApiError.badRequest("Choose valid saved business leads.");
  await expireInterruptedRuns(Run, userId);
  if (input.requestId) {
    const existing = await Run.findOne({ userId, requestId: input.requestId, hiddenFromHistory: { $ne: true } }).lean();
    if (existing) return serializeRun(existing);
  }
  const [admin, aiConfig, source] = await Promise.all([
    getQualificationConfig(), getOrCreateRecommendationConfig(), loadContext(userId, role, input.runId),
  ]);
  if (!admin.enabled) throw ApiError.conflict("Lead qualification is disabled by an administrator.");
  let sourceLeads;
  if (role === "Business") {
    sourceLeads = await Lead.find({ jobId: source.runId, userId, _id: { $in: input.leadIds } }).lean();
  } else {
    sourceLeads = source.scan.results.filter((lead) => lead.saved && input.leadIds.includes(String(lead.id)));
  }
  if (sourceLeads.length !== new Set(input.leadIds).size) throw ApiError.badRequest("One or more selected leads are not saved under this account.");
  const enabled = getGeminiModels(aiConfig).filter(({ enabled: isEnabled }) => isEnabled);
  const requested = input.model || "auto";
  const models = selectGeminiModels(enabled, requested);
  if (role === "Business" && requested === "auto") {
    const recommendationModel = [source.recommendation?.requestedModel, source.recommendation?.providerModel]
      .find((candidate) => models.includes(candidate));
    if (recommendationModel) {
      models.splice(models.indexOf(recommendationModel), 1);
      models.unshift(recommendationModel);
    }
  }
  const weights = role === "Business" ? admin.business : admin.service;
  if (!Array.isArray(weights) || weights.length !== 5 || weights.reduce((sum, value) => sum + value, 0) !== 100) {
    throw ApiError.conflict("Administrator qualification weights must total 100.");
  }
  const labels = criteriaLabels[role];
  const results = [];
  const singleProviderModel = () => {
    const usedModels = new Set(results.map((result) => result.providerModel));
    return usedModels.size === 1 ? [...usedModels][0] : undefined;
  };
  const usage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  const contactVerificationState = {};
  let pending;
  try {
    pending = await Run.create({ userId, role, sourceRunId: source.runId, contextId: source.contextId,
      title: source.title, model: requested, style: input.style || "balanced", status: "running",
      requestId: input.requestId, leaseUntil: new Date(Date.now() + leaseMs), configVersion: admin.version });
  } catch (error) {
    if (error.code !== 11000) throw error;
    const existing = input.requestId && await Run.findOne({ userId, requestId: input.requestId, hiddenFromHistory: { $ne: true } }).lean();
    if (existing) return serializeRun(existing);
    throw ApiError.conflict("A qualification is already running for this account.");
  }
  const activeRun = { _id: pending._id, status: "running" };
  let leaseLost = false;
  const heartbeat = setInterval(() => {
    Run.updateOne(activeRun, { $set: { leaseUntil: new Date(Date.now() + leaseMs) } }).then(result => {
      if (!result.matchedCount) leaseLost = true;
    }).catch(() => { /* The existing lease covers short database outages. */ });
  }, leaseMs / 3);
  heartbeat.unref();
  const finish = (status, errorMessage = "") => Run.findOneAndUpdate(activeRun, {
    $set: { status, errorMessage, providerModel: singleProviderModel() || "", leads: results, usage, durationMs: Date.now() - startedAt },
    $unset: { leaseUntil: 1 },
  }, { returnDocument: "after" });
  try {
    await mapWithConcurrency(sourceLeads, 3, async (record) => {
      if (leaseLost) throw ApiError.conflict(interruptedMessage);
      const lead = mapLead(role, record);
      const verificationResult = await verifyLeadContacts(userId, role, record, lead, contactVerificationState);
      const { claimedEmailValues = [], ...contactVerification } = verificationResult;
      const claimedEmails = new Set(claimedEmailValues.map((email) => email.trim().toLowerCase()));
      const safeLead = redactClaimedEmails(lead, claimedEmails);
      const safeRecord = redactClaimedEmails(record, claimedEmails);
      const leadContext = { ...safeRecord, mappedContactDetails: { name: safeLead.name, organizationName: safeLead.organizationName,
        email: safeLead.contact?.email || safeLead.sourceDetails?.email || "", phones: safeLead.phones }, contactVerification };
      const { systemPrompt, userPrompt } = contextPrompt(role, source.context, source.recommendation, admin, leadContext, input.style || "balanced");
      const assessment = await generateWithSelectedProvider({
        modelKey: "fast", models, systemPrompt, userPrompt,
        validateOutput: (text) => {
          const parsed = validateAssessment(text);
          if (parsed.criteria.some((item, index) => item.criterion !== labels[index])) {
            throw new ApiError(502, "The AI model returned different qualification criteria than configured.");
          }
          return parsed;
        },
      });
      usage.inputTokens += assessment.inputTokens || 0;
      usage.outputTokens += assessment.outputTokens || 0;
      usage.totalTokens += assessment.totalTokens || 0;
      const criteria = assessment.parsed.criteria;
      const scores = criteria.map((item, index) => ({ criterion: labels[index], rating: item.rating,
        evidence: item.evidence || "No supporting evidence provided.", points: Math.round(item.rating * weights[index] / 100) }));
      const score = Math.max(0, Math.min(100, scores.reduce((total, item) => total + item.points, 0)));
      const reachability = contactState(role, record, contactVerification);
      safeLead.contactVerification = contactVerification;
      results.push({ sourceLeadId: role === "Business" ? String(record._id) : String(record.id), lead: safeLead, score, scores,
        providerModel: assessment.providerModel,
        status: qualificationStatus(score), decision: "Pending", rationale: assessment.parsed.rationale,
        ...reachability, contactVerification });
    });
  } catch (error) {
    if (error.fallbackReason === "invalid_response") error.message = "The AI models returned invalid lead score details. Try again shortly.";
    await finish("failed", String(error.message || "AI qualification failed.").slice(0, 400));
    throw error;
  } finally {
    clearInterval(heartbeat);
  }
  const doc = await finish("completed");
  if (!doc) throw ApiError.conflict(interruptedMessage);
  return serializeRun(doc);
}

export function serializeRun(doc) {
  const data = doc.toObject ? doc.toObject() : doc;
  return { id: String(data._id), role: data.role, campaignId: String(data.contextId), sourceRunId: String(data.sourceRunId),
    title: data.title, model: data.model, providerModel: data.providerModel, style: data.style, status: data.status,
    createdAt: data.createdAt, configVersion: data.configVersion, errorMessage: data.errorMessage, leads: data.leads.map((item) => ({ ...item,
      id: item.sourceLeadId, ...item.lead, scores: item.scores.map((score) => score.points), score: item.score,
      status: qualificationStatus(item.score), decision: item.decision || "Pending",
      criteriaEvidence: item.scores, contactReadiness: item.contactReadiness, whatsappAvailable: item.whatsappAvailable,
      contactVerification: item.contactVerification || item.lead?.contactVerification,
    })) };
}

export async function listQualificationRuns(userId, role) {
  const Run = qualificationRunModel(role);
  await expireInterruptedRuns(Run, userId);
  const runs = await Run.find({ userId, role, status: { $ne: "running" }, hiddenFromHistory: { $ne: true } }).sort({ createdAt: -1, _id: -1 }).limit(50).lean();
  return runs.map(serializeRun);
}

export async function getQualificationRequest(userId, role, requestId) {
  const Run = qualificationRunModel(role);
  await expireInterruptedRuns(Run, userId);
  const run = await Run.findOne({ userId, requestId, hiddenFromHistory: { $ne: true } }).lean();
  if (!run) throw ApiError.notFound("Qualification request not found.");
  return serializeRun(run);
}

export async function getQualificationRun(userId, role, id) {
  const run = await qualificationRunModel(role).findOne({ _id: id, userId, role, hiddenFromHistory: { $ne: true } }).lean();
  if (!run) throw ApiError.notFound("Qualification run not found.");
  return serializeRun(run);
}

export async function deleteQualificationRun(userId, role, id) {
  const Run = qualificationRunModel(role);
  const run = await Run.findOneAndUpdate(
    { _id: id, userId, role, status: { $ne: "running" }, hiddenFromHistory: { $ne: true } },
    [{ $set: { hiddenFromHistory: true, leads: { $filter: {
      input: "$leads", as: "lead", cond: { $eq: ["$$lead.decision", "Approved"] },
    } } } }],
    { updatePipeline: true, projection: { _id: 1 } }
  );
  if (!run) throw ApiError.notFound("Qualification history item not found.");
  return { id: String(run._id), deleted: true };
}

export async function decideQualificationLead(userId, role, runId, leadId, decision) {
  const Run = qualificationRunModel(role);
  const scope = { _id: runId, userId, role, hiddenFromHistory: { $ne: true } };
  const pendingLead = { sourceLeadId: leadId, decision: { $in: ["Pending", null] } };
  if (decision === "Approved") pendingLead.score = { $gte: QUALIFIED_MIN_SCORE };
  const updated = await Run.findOneAndUpdate(
    { ...scope, status: "completed", leads: { $elemMatch: pendingLead } },
    { $set: { "leads.$.decision": decision } },
    { returnDocument: "after" }
  );
  if (updated) return serializeRun(updated);

  const run = await Run.findOne(scope).lean();
  if (!run) throw ApiError.notFound("Qualification run not found.");
  if (run.status !== "completed") throw ApiError.conflict("Only completed qualification runs can be reviewed for approval or rejection.");
  const lead = run.leads.find((item) => item.sourceLeadId === leadId);
  if (!lead) throw ApiError.notFound("Lead result not found.");
  if (lead.decision === decision) return serializeRun(run);
  if (lead.decision && lead.decision !== "Pending") throw ApiError.conflict("A decision has already been recorded for this lead.");
  if (decision === "Approved" && lead.score < QUALIFIED_MIN_SCORE) {
    throw ApiError.conflict(`A score of ${QUALIFIED_MIN_SCORE}% or higher is required to approve a lead.`);
  }
  throw ApiError.conflict("The lead changed. Refresh the results and try again.");
}

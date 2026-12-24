import mongoose from "mongoose";

const { Schema } = mongoose;
const scoreSchema = new Schema({ criterion: String, rating: { type: Number, min: 0, max: 100 }, points: { type: Number, min: 0, max: 100 }, evidence: String }, { _id: false });
const leadResultSchema = new Schema({
  sourceLeadId: { type: String, required: true },
  lead: { type: Schema.Types.Mixed, required: true },
  providerModel: String,
  score: { type: Number, min: 0, max: 100, required: true },
  scores: { type: [scoreSchema], default: [] },
  status: { type: String, enum: ["Qualified", "Needs Review", "Not Qualified"], required: true },
  decision: { type: String, enum: ["Pending", "Approved", "Rejected"], default: "Pending" },
  rationale: { type: String, default: "" },
  contactReadiness: { type: String, enum: ["Both verified", "Verified email", "Verified phone", "Email and WhatsApp", "WhatsApp available", "Verified phone and WhatsApp", "Needs contact details"], required: true },
  verifiedWorkEmail: { type: Boolean, default: false },
  verifiedPhone: { type: Boolean, default: false },
  whatsappAvailable: { type: Boolean, default: false },
  contactVerification: { type: Schema.Types.Mixed, default: {} },
}, { _id: false });

const runSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  role: { type: String, enum: ["Business", "Service"], required: true },
  sourceRunId: { type: Schema.Types.ObjectId, required: true },
  contextId: { type: Schema.Types.ObjectId, required: true },
  title: { type: String, required: true },
  model: { type: String, required: true },
  providerModel: { type: String, default: "" },
  style: { type: String, enum: ["conservative", "balanced", "creative"], default: "balanced" },
  status: { type: String, enum: ["running", "completed", "failed"], required: true },
  requestId: String,
  leaseUntil: Date,
  hiddenFromHistory: { type: Boolean, default: false },
  errorMessage: { type: String, default: "" },
  leads: { type: [leadResultSchema], default: [] },
  configVersion: { type: Number, default: 1 },
  usage: { type: Schema.Types.Mixed, default: {} },
  durationMs: { type: Number, default: 0 },
}, { timestamps: true });
runSchema.index({ userId: 1, role: 1, createdAt: -1 });
runSchema.index({ userId: 1, role: 1, contextId: 1 });
runSchema.index({ userId: 1, requestId: 1 }, { unique: true, partialFilterExpression: { requestId: { $type: "string" } } });
runSchema.index({ userId: 1, status: 1 }, { unique: true, partialFilterExpression: { status: "running" } });

const criteriaSchema = new Schema({
  key: { type: String, unique: true, default: "default" },
  business: { type: [Number], default: [30, 25, 20, 15, 10] },
  service: { type: [Number], default: [30, 20, 25, 10, 15] },
  enabled: { type: Boolean, default: true },
  instructions: { type: String, trim: true, maxlength: 3000, default: "" },
  version: { type: Number, default: 1 },
  updatedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
}, { timestamps: true, collection: "LeadQualificationConfig" });

export const BusinessLeadQualificationRun = mongoose.model("BusinessLeadQualificationRun", runSchema.clone(), "BusinessLeadQualificationRuns");
export const ServiceLeadQualificationRun = mongoose.model("ServiceLeadQualificationRun", runSchema.clone(), "ServiceLeadQualificationRuns");
export function qualificationRunModel(role) {
  return role === "Business" ? BusinessLeadQualificationRun : ServiceLeadQualificationRun;
}
export const LeadQualificationConfig = mongoose.model("LeadQualificationConfig", criteriaSchema);

export const MATCHED_LEAD_STAGES = ["Qualified", "Contacted", "Responded", "Converted", "Lost"];

const pipelineFields = {
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  revision: Number,
  stages: { type: Map, of: { type: String, enum: MATCHED_LEAD_STAGES } },
  decisions: { type: Map, of: new Schema({
    state: { type: String, enum: ["Saved", "Discarded"], required: true },
    decidedAt: { type: Date, required: true },
  }, { _id: false }) },
};

const matchedLeadStagesSchema = new Schema({ ...pipelineFields,
  serviceId: { type: Schema.Types.ObjectId, ref: "ServiceListing", required: true },
}, { timestamps: true, collection: "ServiceMatchedLeadStages" });
matchedLeadStagesSchema.index({ userId: 1, serviceId: 1 }, { unique: true });

export const ServiceMatchedLeadStages = mongoose.model("ServiceMatchedLeadStages", matchedLeadStagesSchema);

const businessLeadPipelineSchema = new Schema({ ...pipelineFields,
  campaignId: { type: Schema.Types.ObjectId, ref: "Campaign", required: true },
}, { timestamps: true, collection: "BusinessLeadPipeline" });
businessLeadPipelineSchema.index({ userId: 1, campaignId: 1 }, { unique: true });

export const BusinessLeadPipeline = mongoose.model("BusinessLeadPipeline", businessLeadPipelineSchema);

const contactVerificationCacheSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  provider: { type: String, enum: ["First Penguin WhatsApp Checker", "Apify WhatsApp Validator", "DevScrapper WhatsApp Validator", "Vero API WhatsApp Number Checker", "Mu0i Email Verifier", "Bouncelayer Email Verifier", "BounceVerify Email Verifier", "Hunter"], required: true },
  kind: { type: String, enum: ["whatsapp", "email"], required: true },
  valueHash: { type: String, required: true },
  status: { type: String, required: true },
  score: { type: Number, min: 0, max: 100, default: null },
  checkedAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
}, { timestamps: true, collection: "LeadContactVerificationCache" });
contactVerificationCacheSchema.index({ userId: 1, provider: 1, kind: 1, valueHash: 1 }, { unique: true });
contactVerificationCacheSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const LeadContactVerificationCache = mongoose.model("LeadContactVerificationCache", contactVerificationCacheSchema);

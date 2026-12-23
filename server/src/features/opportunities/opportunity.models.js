import mongoose from "mongoose";

const resultSchema = new mongoose.Schema({
  id: { type: String, required: true },
  name: { type: String, required: true, maxlength: 300 },
  handle: { type: String, required: true, maxlength: 255 },
  sourceUrl: { type: String, required: true, maxlength: 2048 },
  domain: { type: String, required: true, maxlength: 255 },
  source: { type: String, enum: ["Google Search", "LinkedIn", "Instagram"] },
  organizationName: { type: String, default: "", maxlength: 160 },
  companyWebsite: { type: String, default: "", maxlength: 2048 },
  companyWebsiteSource: { type: String, default: "", maxlength: 80 },
  websiteLookup: { type: mongoose.Schema.Types.Mixed, default: null },
  websiteContactLookup: { type: mongoose.Schema.Types.Mixed, default: null },
  listingContactLookup: { type: mongoose.Schema.Types.Mixed, default: null },
  sourceDetails: {
    email: String,
    phone: String,
    profileUrl: String,
    personName: String,
    organizationName: String,
    emailSource: String,
    emailUrl: String,
    phoneSource: String,
    phoneUrl: String,
  },
  lookupIdentity: { type: mongoose.Schema.Types.Mixed, default: undefined },
  posted: { type: String, default: "", maxlength: 80 },
  category: { type: String, default: "Service request", maxlength: 80 },
  location: { type: String, default: "", maxlength: 120 },
  match: { type: Number, required: true, min: 0, max: 100 },
  tier: { type: String, enum: ["high", "medium", "low"], required: true },
  tags: { type: [String], default: [] },
  quote: { type: String, default: "", maxlength: 1200 },
  reason: { type: [String], default: [] },
  saved: { type: Boolean, default: false },
  contact: { type: mongoose.Schema.Types.Mixed, default: null },
  contactLockUntil: Date,
}, { _id: false });

const actorAttemptSchema = new mongoose.Schema({
  actorId: { type: String, required: true },
  runId: { type: String, default: "" },
  status: { type: String, required: true, maxlength: 40 },
  startedAt: { type: Date, default: Date.now },
  error: { type: String, default: "", maxlength: 500 },
}, { _id: false });

const opportunityScanSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  serviceId: { type: mongoose.Schema.Types.ObjectId, ref: "ServiceListing", required: true },
  service: {
    name: { type: String, required: true, maxlength: 120 },
    category: { type: String, default: "", maxlength: 80 },
    customCategory: { type: String, default: "", maxlength: 60 },
    keywords: { type: [String], default: [] },
    targetMarket: { type: [String], default: [] },
    locations: { type: [String], default: [] },
  },
  queries: { type: [String], required: true },
  maxRecords: Number,
  scraperPlan: { type: [{ actorId: String, source: String, maxRecords: Number, _id: false }], default: undefined },
  status: {
    type: String,
    enum: ["starting", "running", "completed", "failed", "cancelled"],
    default: "starting",
    index: true,
  },
  actorId: { type: String, default: "" },
  actorRunId: { type: String, default: "" },
  actorStatus: { type: String, default: "starting" },
  actorIndex: { type: Number, default: 0 },
  actorLimit: Number,
  actorAttempts: { type: [actorAttemptSchema], default: [] },
  sourceRuns: { type: [mongoose.Schema.Types.Mixed], default: undefined },
  results: { type: [resultSchema], default: [] },
  stats: {
    duplicates: { type: Number, default: 0, min: 0 },
    incomplete: { type: Number, default: 0, min: 0 },
    invalidSkipped: { type: Number, default: 0, min: 0 },
  },
  errorMessage: { type: String, default: "", maxlength: 500 },
  pollLockUntil: { type: Date, default: null },
  cancellingAt: { type: Date, default: null },
  pollFailures: { type: Number, default: 0 },
}, { timestamps: true, versionKey: false });

opportunityScanSchema.index({ userId: 1, serviceId: 1, createdAt: -1 });
opportunityScanSchema.index(
  { userId: 1 },
  {
    name: "unique_active_opportunity_scan_per_user",
    unique: true,
    partialFilterExpression: { status: { $in: ["starting", "running"] } },
  },
);

export const OpportunityScan = mongoose.model("OpportunityScan", opportunityScanSchema);
export const OpportunityScraperSettings = mongoose.model("OpportunityScraperSettings", new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, required: true, unique: true },
  actors: { type: mongoose.Schema.Types.Mixed, required: true },
}));

import mongoose from "mongoose";

const { Schema } = mongoose;
const reference = (ref) => ({ type: Schema.Types.ObjectId, ref, required: true });
const sourceRunSchema = new Schema({
  source: { type: String, required: true },
  limit: { type: Number, required: true },
  expectedRuns: { type: Number, required: true },
  completedBeforeQueue: Number,
  runIds: [String],
  requests: { type: [Schema.Types.Mixed], default: undefined },
  retryAfter: Date,
  timedOutIds: { type: [String], default: undefined },
  preview: { type: [Schema.Types.Mixed], default: undefined },
  stats: { type: Schema.Types.Mixed },
  issues: { type: [String], default: undefined },
  status: String,
}, { _id: false });

const jobSchema = new Schema({
  userId: reference("User"),
  campaignId: reference("Campaign"),
  source: String,
  sourceRuns: { type: [sourceRunSchema], default: undefined },
  audienceDescription: String,
  keyword: String,
  keywords: { type: [String], default: undefined },
  location: { type: String, required: true },
  maxRecords: { type: Number, required: true },
  status: { type: String, enum: ["starting", "running", "completed", "failed", "cancelled"], required: true },
  apifyRunId: String,
  apifyRunIds: { type: [String], default: undefined },
  recordsCount: { type: Number, default: 0 },
  errorMessage: String,
  completedAt: Date,
  reviewRequired: Boolean,
  apolloPreview: { type: Schema.Types.Mixed },
  apolloLockUntil: Date,
  emailEnrichmentRuns: { type: Schema.Types.Mixed },
  hiddenFromSavedHistory: Boolean,
  queuedRequests: { type: [Schema.Types.Mixed], default: undefined },
  activeRequest: String,
  cancellingAt: Date,
  cancelCheckAt: Date,
  expiresAt: Date,
  attemptStartedAt: Date,
}, { timestamps: true, collection: "DataCollectionJobs" });

jobSchema.index({ userId: 1, createdAt: -1 });
jobSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
jobSchema.index({ userId: 1 }, {
  unique: true,
  partialFilterExpression: { status: { $in: ["starting", "running"] } },
});

const leadSchema = new Schema({
  jobId: reference("DataCollectionJob"),
  campaignId: reference("Campaign"),
  userId: reference("User"),
  sourceId: { type: String, required: true },
  source: String,
  name: { type: String, required: true },
  location: String,
  website: String,
  sourceEmail: String,
  sourcePhone: String,
  profileUrl: { type: String, required: true },
  needsReview: Boolean,
  apollo: { type: Schema.Types.Mixed },
  branches: { type: [new Schema({ address: String, matches: [String], headquarters: Boolean }, { _id: false })], default: undefined },
  jobTitle: String,
  company: String,
  locationMatch: { type: String, enum: ["area", "city"] },
}, { timestamps: true, collection: "Leads" });

leadSchema.index({ jobId: 1, sourceId: 1 }, { unique: true });

export const DataCollectionJob = mongoose.model("DataCollectionJob", jobSchema);
export const Lead = mongoose.model("Lead", leadSchema);
export const ScraperSettings = mongoose.model("ScraperSettings", new Schema({
  userId: { ...reference("User"), unique: true },
  sources: { type: Schema.Types.Mixed, required: true },
}));

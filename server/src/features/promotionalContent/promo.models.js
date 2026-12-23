import mongoose from "mongoose";

const { Schema } = mongoose;
const reference = (ref) => ({ type: Schema.Types.ObjectId, ref, required: true });
export const PROMO_ROLES = ["business", "service_provider"];
const sourceFields = {
  role: { type: String, enum: PROMO_ROLES, default: "business" },
  campaignId: { type: Schema.Types.ObjectId, ref: "Campaign", required() { return this.role !== "service_provider"; } },
  serviceId: { type: Schema.Types.ObjectId, ref: "ServiceListing", required() { return this.role === "service_provider"; } },
};
export const CONTENT_TYPES = ["Advertisement", "Post", "Story", "Reel"];
export const IMAGE_SIZES = {
  Advertisement: { width: 1024, height: 1024 },
  Post: { width: 1024, height: 1280 },
  Story: { width: 864, height: 1536 },
};

const settingsSchema = new Schema({
  type: { type: String, enum: CONTENT_TYPES, unique: true, required: true },
  systemPrompt: { type: String, required: true, maxlength: 4000 },
  userPrompt: { type: String, required: true, maxlength: 4000 },
  allowEdit: { type: Boolean, default: true },
  allowReset: { type: Boolean, default: true },
  version: { type: Number, default: 1 },
}, { timestamps: true });

const policySchema = new Schema({
  key: { type: String, unique: true, default: "business" },
  claims: { type: Boolean, default: true },
  spam: { type: Boolean, default: true },
  approval: { type: Boolean, default: true },
  format: { type: Boolean, default: true },
  daily: { type: Number, default: 40, min: 1, max: 50 },
  globalDaily: { type: Number, default: 100, min: 1, max: 100 },
  regeneration: { type: Number, default: 2, min: 0, max: 10 },
  version: { type: Number, default: 1 },
}, { timestamps: true });

const promptSchema = new Schema({
  userId: reference("User"),
  ...sourceFields,
  type: { type: String, enum: CONTENT_TYPES, required: true },
  prompt: { type: String, required: true },
  model: String,
  promptVersion: Number,
  expiresAt: { type: Date, required: true },
}, { timestamps: true });
promptSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const contentSchema = new Schema({
  userId: reference("User"),
  ...sourceFields,
  sourceName: String,
  brandName: String,
  requestId: { type: String, required: true },
  rootId: { type: Schema.Types.ObjectId, required: true },
  version: { type: Number, default: 1 },
  type: { type: String, enum: CONTENT_TYPES, required: true },
  prompt: String,
  promptVersion: Number,
  headline: String,
  caption: String,
  hashtags: String,
  cta: String,
  imagePrompt: String,
  model: String,
  tokens: Number,
  textState: { type: String, enum: ["generating", "ready", "failed"], default: "generating" },
  imageState: { type: String, enum: ["pending", "generating", "ready", "failed"], default: "pending" },
  image: { type: Buffer, select: false },
  imageMimeType: String,
  imageWidth: Number,
  imageHeight: Number,
  imageError: String,
  imageStartedAt: Date,
  imageRetryAt: Date,
  scenes: { type: [{ _id: false, text: String, imagePrompt: String }], default: undefined },
  reelScenesReady: Number,
  video: { type: Buffer, select: false },
  videoDuration: Number,
  videoWidth: Number,
  videoHeight: Number,
  parentId: Schema.Types.ObjectId,
  error: String,
  status: { type: String, enum: ["Draft", "Approved"], default: "Draft" },
  downloadedAt: Date,
}, { timestamps: true });
contentSchema.index({ userId: 1, requestId: 1 }, { unique: true });
contentSchema.index({ userId: 1, rootId: 1, version: 1 }, { unique: true });
contentSchema.index({ userId: 1, textState: 1, createdAt: -1 });

const quotaSchema = new Schema({
  key: { type: String, unique: true, required: true },
  count: { type: Number, default: 0 },
  neurons: { type: Number, default: 0 },
  expiresAt: { type: Date, required: true },
});
quotaSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const reelSceneSchema = new Schema({
  userId: reference("User"),
  contentId: reference("PromoContent"),
  index: { type: Number, required: true },
  image: { type: Buffer, required: true },
}, { timestamps: true });
reelSceneSchema.index({ contentId: 1, index: 1 }, { unique: true });

export const PromoConfig = mongoose.model("PromoConfig", settingsSchema);
export const ServicePromoConfig = mongoose.model("ServicePromoConfig", settingsSchema.clone());
export const PromoPolicy = mongoose.model("PromoPolicy", policySchema);
export const PromoPrompt = mongoose.model("PromoPrompt", promptSchema);
export const PromoContent = mongoose.model("PromoContent", contentSchema);
export const PromoQuota = mongoose.model("PromoQuota", quotaSchema);
export const PromoReelScene = mongoose.model("PromoReelScene", reelSceneSchema);

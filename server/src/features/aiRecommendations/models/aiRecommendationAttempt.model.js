import mongoose from "mongoose";

const { Schema } = mongoose;

const schema = new Schema({
  userId: { type: Schema.Types.ObjectId, required: true },
  campaignId: { type: Schema.Types.ObjectId, required: true },
  campaignName: String,
  requestedModel: String,
  model: String,
  providerStatus: Number,
  errorStatus: Number,
  modelFailures: {
    type: [new Schema({ model: String, reason: String, status: Number, durationMs: Number, part: Number, totalTokens: Number }, { _id: false })],
    default: undefined,
  },
  outcome: { type: String, enum: ["running", "gemini", "openai-compatible", "fallback", "reused", "failed"], required: true },
  errorMessage: String,
  recommendationId: Schema.Types.ObjectId,
  totalTokens: Number,
  durationMs: Number,
  createdAt: { type: Date, default: Date.now, index: true },
});

export const AIRecommendationAttempt = mongoose.model("AIRecommendationAttempt", schema);

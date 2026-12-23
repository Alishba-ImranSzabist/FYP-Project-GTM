import { ApiError } from "../../utils/ApiError.js";
import { PromoQuota } from "./promo.models.js";

export const DAILY_NEURONS = 9500; // Leave headroom for rounding and dashboard usage.
const imageNeurons = ({ width, height }) => Math.ceil(Math.ceil(width / 512) * Math.ceil(height / 512) * 26.05);

function dayScope(scope, now) {
  const day = now.toISOString().slice(0, 10);
  return { key: `${day}:${scope}`, expiresAt: new Date(now.getTime() + 3 * 86400000) };
}

export function dailyQuotaError(message) {
  const reset = new Date();
  reset.setUTCHours(24, 0, 0, 0);
  const error = ApiError.tooManyRequests(message);
  error.retryAfter = String(Math.max(1, Math.ceil((reset.getTime() - Date.now()) / 1000)));
  return error;
}

async function reserve(scope, maxCount, neurons = 0, now = new Date()) {
  const { key, expiresAt } = dayScope(scope, now);
  const filter = { key, count: { $lt: maxCount }, neurons: { $lte: DAILY_NEURONS - neurons } };
  const update = { $inc: { count: 1, neurons }, $setOnInsert: { expiresAt } };
  try {
    await PromoQuota.findOneAndUpdate(
      filter, update,
      { upsert: true, returnDocument: "after", setDefaultsOnInsert: false },
    );
    return key;
  } catch (error) {
    if (error.code !== 11000) throw error;
    // Two simultaneous reservations may race to insert the same daily counter.
    const result = await PromoQuota.findOneAndUpdate(filter, update, { returnDocument: "after" });
    if (result) return key;
    throw dailyQuotaError("Daily generation limit reached. The quota resets at 00:00 UTC (5 AM Pakistan time).");
  }
}

export function reserveText(userId, purpose, policy) {
  return reserve(`${purpose}:${userId}`, purpose === "prompt" ? policy.daily * 4 : policy.daily * 2 + 1);
}

export async function reserveImage(userId, policy, { width, height }) {
  const neurons = imageNeurons({ width, height });
  const now = new Date();
  const userKey = await reserve(`image:${userId}`, policy.daily, 0, now);
  try {
    await reserve("images:global", policy.globalDaily, neurons, now);
  } catch (error) {
    // No provider request was made.
    await PromoQuota.updateOne({ key: userKey }, { $inc: { count: -1 } });
    throw error;
  }
}

export async function checkReelQuota(userId, policy, count, { width, height }) {
  if (!count) return;
  const now = new Date();
  const keys = [dayScope(`image:${userId}`, now).key, dayScope("images:global", now).key];
  const counters = await PromoQuota.find({ key: { $in: keys } }).lean();
  const user = counters.find(row => row.key === keys[0]);
  const global = counters.find(row => row.key === keys[1]);
  const neurons = imageNeurons({ width, height });
  if ((user?.count || 0) + count > policy.daily || (global?.count || 0) + count > policy.globalDaily ||
      (global?.neurons || 0) + count * neurons > DAILY_NEURONS) {
    throw dailyQuotaError(`This Reel needs ${count} more scene images. Daily image quota is insufficient. Retry after 00:00 UTC (5 AM Pakistan time).`);
  }
}

import { Campaign } from '../campaigns/campaign.model.js';
import { ServiceListing } from '../serviceListings/serviceListing.model.js';
import { User } from '../users/user.model.js';
import { Lead } from '../dataEnrichment/dataEnrichment.models.js';
import { OpportunityScan } from '../opportunities/opportunity.models.js';
import { BusinessLeadQualificationRun, ServiceLeadQualificationRun } from '../leadQualification/leadQualification.models.js';
import { AIRecommendationAttempt } from '../aiRecommendations/models/aiRecommendationAttempt.model.js';

const DAY = 86400000;
export function periods(days, now = new Date()) {
  const start = new Date(now.getTime() - days * DAY);
  const chartStart = new Date(now.getTime() - 84 * DAY);
  return { start, chartStart, now };
}
const dateFilter = (start, now) => ({ $gte: start, $lte: now });
async function series(model, match, start, now, unwind) {
  const pipeline = [{ $match: { ...match, createdAt: dateFilter(start, now) } }];
  if (unwind) pipeline.push({ $unwind: unwind });
  pipeline.push({ $group: { _id: { $floor: { $divide: [{ $subtract: ['$createdAt', start] }, 7 * DAY] } }, count: { $sum: 1 } } });
  const rows = await model.aggregate(pipeline);
  const values = Array(12).fill(0);
  for (const row of rows) if (row._id >= 0 && row._id <= 12) values[Math.min(row._id, 11)] += row.count;
  return values;
}
async function qualifiedSeries(model, userId, start, now) {
  const rows = await model.aggregate([{ $match: { userId, status: 'completed', createdAt: dateFilter(start, now) } }, { $unwind: '$leads' }, { $match: { 'leads.status': 'Qualified' } }, { $group: { _id: { week: { $floor: { $divide: [{ $subtract: ['$createdAt', start] }, 7 * DAY] } }, source: '$sourceRunId', lead: '$leads.sourceLeadId' } } }, { $group: { _id: '$_id.week', count: { $sum: 1 } } }]);
  const values = Array(12).fill(0); for (const row of rows) if (row._id >= 0 && row._id <= 12) values[Math.min(row._id, 11)] += row.count; return values;
}
async function usage(model, start, now, success) {
  const match = { createdAt: dateFilter(start, now) };
  const [requests, completed] = await Promise.all([model.countDocuments(match), model.countDocuments({ ...match, ...success })]);
  return { requests, success: requests ? Math.round(completed / requests * 100) : null };
}
export async function getDashboard(user, days) {
  const { start, chartStart, now } = periods(days);
  const range = dateFilter(start, now);
  if (user.role === 'admin') {
    const [active, campaigns, business, service, a, b, ai, q1, q2, discovery] = await Promise.all([
      User.countDocuments({ isActive: true }), Campaign.countDocuments({ createdAt: range }),
      User.countDocuments({ isActive: true, role: 'business' }), User.countDocuments({ isActive: true, role: 'service_provider' }),
      series(User, { role: 'business' }, chartStart, now), series(User, { role: 'service_provider' }, chartStart, now),
      usage(AIRecommendationAttempt, start, now, { outcome: { $in: ['gemini', 'openai-compatible'] } }),
      usage(BusinessLeadQualificationRun, start, now, { status: 'completed' }), usage(ServiceLeadQualificationRun, start, now, { status: 'completed' }),
      usage(OpportunityScan, start, now, { status: 'completed' })]);
    const requests = q1.requests + q2.requests;
    const completed = await Promise.all([BusinessLeadQualificationRun.countDocuments({ createdAt: range, status: 'completed' }), ServiceLeadQualificationRun.countDocuments({ createdAt: range, status: 'completed' })]);
    return { stats: [active, campaigns, null], activity: [a,b], distribution: [business,service], usage: [ai, { requests, success: requests ? Math.round(completed.reduce((x,y)=>x+y,0)/requests*100) : null }, { requests:null, success:null }, discovery] };
  }
  const business = user.role === 'business';
  const userId = user._id;
  const source = business ? Lead : OpportunityScan;
  const run = business ? BusinessLeadQualificationRun : ServiceLeadQualificationRun;
  const sourceMatch = business ? { userId } : { userId, status:'completed' };
  const count = async (match) => {
    if (business) return source.countDocuments(match);
    const rows = await source.aggregate([{ $match: match }, { $project: { count: { $size: { $ifNull: ['$results', []] } } } }, { $group: { _id:null, count:{ $sum:'$count' } } }]);
    return rows[0]?.count || 0;
  };
  const [active,total,existing,qualified,a,b] = await Promise.all([
    (business ? Campaign : ServiceListing).countDocuments({ userId, status:'active', ...(business ? { $or:[{endDate:null},{endDate:{$gte:now}}] } : {}) }),
    count({...sourceMatch,createdAt:range}), count({...sourceMatch,createdAt:{$lt:start}}),
    run.aggregate([{ $match:{userId,status:'completed',createdAt:range} },{$sort:{createdAt:-1,_id:-1}},{$unwind:'$leads'},{$group:{_id:{source:'$sourceRunId',lead:'$leads.sourceLeadId'},status:{$first:'$leads.status'},decision:{$first:'$leads.decision'}}},{$match:{status:'Qualified'}},{$group:{_id:null,count:{$sum:1},pending:{$sum:{$cond:[{$eq:['$decision','Pending']},1,0]}}}}]),
    series(source,sourceMatch,chartStart,now,business?null:'$results'), qualifiedSeries(run,userId,chartStart,now)]);
  return {stats:[active,total,qualified[0]?.count||0],activity:[a,b],distribution:[total,existing],pending:qualified[0]?.pending||0,drafts:null};
}

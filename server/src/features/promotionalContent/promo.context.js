import { Types } from "mongoose";
import { Campaign } from "../campaigns/campaign.model.js";
import { AIRecommendation } from "../aiRecommendations/models/aiRecommendation.model.js";
import { buildCampaignContext } from "../aiRecommendations/services/context/campaignContext.service.js";
import { Lead } from "../dataEnrichment/dataEnrichment.models.js";
import { BusinessLeadQualificationRun, ServiceLeadQualificationRun } from "../leadQualification/leadQualification.models.js";
import { listBusinessPipelineLeads, listMatchedLeads } from "../leadQualification/matchedLeads.service.js";
import { ServiceListing } from "../serviceListings/serviceListing.model.js";
import { ServiceProviderProfile } from "../profiles/serviceProviderProfile.model.js";
import { OpportunityScan } from "../opportunities/opportunity.models.js";
import { ApiError } from "../../utils/ApiError.js";

function counts(values) {
  const result = new Map();
  for (const value of values) {
    if (typeof value !== "string" || !value.trim()) continue;
    const label = value.trim().slice(0, 120);
    result.set(label, (result.get(label) || 0) + 1);
  }
  return [...result].sort((a, b) => b[1] - a[1]).slice(0, 12)
    .map(([label, count]) => ({ label, count }));
}

export async function loadPromoContext(userId, campaignId, role = "business") {
  if (role === "service_provider") return loadServicePromoContext(userId, campaignId);
  const campaign = await Campaign.findOne({ _id: campaignId, userId }).lean();
  if (!campaign) throw ApiError.notFound("Campaign not found.");
  const scope = { userId, campaignId };
  const recommendationQuery = { ...scope, hiddenFromHistoryAt: null };
  const [context, approved, recent, collected, qualification, pipeline] = await Promise.all([
    buildCampaignContext(campaign, userId),
    AIRecommendation.findOne({ ...recommendationQuery, status: "approved" }).sort({ createdAt: -1 }).lean(),
    AIRecommendation.findOne({ ...recommendationQuery, status: { $in: ["pending", "draft"] } }).sort({ createdAt: -1 }).lean(),
    Lead.aggregate([
      { $match: { userId: new Types.ObjectId(userId), campaignId: new Types.ObjectId(campaignId) } },
      { $group: { _id: "$sourceId", location: { $first: "$location" }, jobTitle: { $first: "$jobTitle" }, source: { $first: "$source" } } },
      { $facet: {
        total: [{ $count: "count" }],
        locations: [{ $group: { _id: "$location", count: { $sum: 1 } } }, { $match: { _id: { $nin: [null, ""] } } }, { $sort: { count: -1 } }, { $limit: 12 }],
        jobTitles: [{ $group: { _id: "$jobTitle", count: { $sum: 1 } } }, { $match: { _id: { $nin: [null, ""] } } }, { $sort: { count: -1 } }, { $limit: 12 }],
      } },
    ]),
    BusinessLeadQualificationRun.aggregate([
      { $match: { userId: new Types.ObjectId(userId), contextId: new Types.ObjectId(campaignId), status: "completed" } },
      { $sort: { createdAt: -1, _id: -1 } },
      { $unwind: "$leads" },
      { $group: { _id: "$leads.sourceLeadId", status: { $first: "$leads.status" }, decision: { $first: "$leads.decision" } } },
      { $group: { _id: { status: "$status", decision: "$decision" }, count: { $sum: 1 } } },
    ]),
    listBusinessPipelineLeads(userId, campaignId),
  ]);
  const recommendation = approved || recent;
  const saved = pipeline.filter(({ state }) => state === "Saved");
  const summary = collected[0] || {};
  return {
    ...context,
    recommendation: recommendation ? {
      status: recommendation.status,
      targetAudience: recommendation.targetAudience,
      strategy: recommendation.strategy,
      assessment: recommendation.assessment,
      overview: recommendation.overview,
      sections: recommendation.sections,
    } : null,
    leads: {
      total: summary.total?.[0]?.count || 0,
      locations: summary.locations || [],
      jobTitles: summary.jobTitles || [],
      qualification,
      pipelineStages: counts(saved.map(({ stage }) => stage)),
    },
  };
}

async function loadServicePromoContext(userId, serviceId) {
  const service = await ServiceListing.findOne({ _id: serviceId, userId }).lean();
  if (!service) throw ApiError.notFound("Service listing not found.");
  if (!service.name?.trim()) throw ApiError.badRequest("Save a service name before generating promotional content.");
  const owner = new Types.ObjectId(userId);
  const contextId = new Types.ObjectId(serviceId);
  const [profile, opportunities, qualification, pipeline] = await Promise.all([
    ServiceProviderProfile.findOne({ userId }).lean(),
    OpportunityScan.aggregate([
      { $match: { userId: owner, serviceId: contextId, status: "completed" } },
      { $sort: { createdAt: -1, _id: -1 } },
      { $unwind: "$results" },
      { $group: { _id: "$results.id", location: { $first: "$results.location" }, category: { $first: "$results.category" },
        source: { $first: "$results.source" }, matchTier: { $first: "$results.tier" }, saved: { $max: "$results.saved" } } },
      { $facet: {
        total: [{ $count: "count" }],
        saved: [{ $match: { saved: true } }, { $count: "count" }],
        locations: [{ $group: { _id: "$location", count: { $sum: 1 } } }, { $match: { _id: { $nin: [null, ""] } } }, { $sort: { count: -1 } }, { $limit: 12 }],
        categories: [{ $group: { _id: "$category", count: { $sum: 1 } } }, { $match: { _id: { $nin: [null, ""] } } }, { $sort: { count: -1 } }, { $limit: 12 }],
        matchTiers: [{ $group: { _id: "$matchTier", count: { $sum: 1 } } }],
      } },
    ]),
    ServiceLeadQualificationRun.aggregate([
      { $match: { userId: owner, contextId, status: "completed" } },
      { $sort: { createdAt: -1, _id: -1 } },
      { $unwind: "$leads" },
      { $group: { _id: "$leads.sourceLeadId", status: { $first: "$leads.status" }, decision: { $first: "$leads.decision" } } },
      { $group: { _id: { status: "$status", decision: "$decision" }, count: { $sum: 1 } } },
    ]),
    listMatchedLeads(userId, serviceId),
  ]);
  const summary = opportunities[0] || {};
  return {
    service: {
      name: service.name, category: service.category, customCategory: service.customCategory,
      description: service.description, keywords: service.keywords || [], targetMarket: service.targetMarket || [],
      experience: service.experience, rate: service.rate, availability: service.availability,
      locations: service.locations || [], languages: service.languages,
    },
    serviceProfile: profile ? { skills: profile.skills || [], experience: profile.experience || "", portfolioItems: profile.portfolio?.length || 0 } : null,
    opportunities: {
      total: summary.total?.[0]?.count || 0, saved: summary.saved?.[0]?.count || 0,
      locations: summary.locations || [], categories: summary.categories || [], matchTiers: summary.matchTiers || [],
    },
    leads: { qualification, pipelineStages: counts(pipeline.filter(({ state }) => state === "Saved").map(({ stage }) => stage)) },
  };
}

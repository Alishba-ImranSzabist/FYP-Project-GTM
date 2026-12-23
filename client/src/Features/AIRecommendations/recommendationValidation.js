/**
 * Pure validation helpers for AI Recommendations.
 * These checks run before a generation request so incomplete campaigns are
 * explained to the user instead of sending unusable input to the AI service.
 */

import { hasMeaningfulText } from '../../utils/wizardValidation.js';
import { campaignToday } from '../Campaigns/campaignForm.js';

const hasText = (value) => typeof value === 'string' && hasMeaningfulText(value, 2);
const hasItems = (value) => Array.isArray(value) && value.length > 0 && value.every(item => typeof item === 'string' && hasMeaningfulText(item));

export function getRecommendationReadiness(campaign) {
  if (!campaign) {
    return {
      isReady: false,
      missingFields: ["Select a campaign first."],
    };
  }

  if (campaign.status === "completed" || (campaign.status === 'active' && campaign.endDate && campaign.endDate.slice(0, 10) < campaignToday())) {
    return {
      isReady: false,
      missingFields: ["This campaign is completed. Duplicate it to create new recommendations."],
    };
  }

  const missingFields = [];

  if (!hasText(campaign.name)) missingFields.push("Campaign name");
  if (!hasText(campaign.productName)) missingFields.push("Product or offer name");
  if (!String(campaign.objective || '').trim()) missingFields.push("Campaign objective");
  if (!String(campaign.audienceType || '').trim()) missingFields.push("Audience type");
  if (!hasItems(campaign.targetLocations)) missingFields.push("At least one target location");
  if (!hasItems(campaign.keywords)) missingFields.push("At least one campaign keyword");

  return {
    isReady: missingFields.length === 0,
    missingFields,
  };
}

export function getRecommendationReadinessMessage(readiness) {
  if (readiness.isReady) return "This campaign has the minimum details needed for recommendations.";
  if (readiness.missingFields.length === 1 && readiness.missingFields[0].startsWith("This campaign")) {
    return readiness.missingFields[0];
  }
  return `Complete these campaign details first: ${readiness.missingFields.join(", ")}.`;
}

import { PAKISTAN_CITIES } from "../Campaigns/pakistanCities.js";
import { pakistanCitySet, validPakistanLocation, validSearchTerm } from "./collectionValidation.js";

const key = (value) => value.trim().toLowerCase().replace(/\s+/g, " ");
const cities = pakistanCitySet(Object.keys(PAKISTAN_CITIES));

function locationsFrom(value) {
  const valid = (location) => location.length <= 120 && validPakistanLocation(location, cities);
  const lines = (Array.isArray(value) ? value : [value]).flatMap((entry) =>
    typeof entry === "string" ? entry.split(/[\r\n;·]+/).map((line) => line.trim()).filter(Boolean) : []);
  const matches = [];
  for (const line of lines) {
    let parts = [];
    for (const part of line.split(",").map((entry) => entry.trim()).filter(Boolean)) {
      if (/^(?:pakistan|pk)$/i.test(part)) continue;
      parts.push(part);
      if (valid(part)) {
        const location = parts.join(", ");
        if (valid(location)) matches.push(location);
        parts = [];
      }
    }
  }
  return [...new Map(matches.map((location) => [key(location), location])).values()].slice(0, 5);
}

export function campaignAudienceDescription(campaign) {
  return [campaign?.audience, campaign?.interests]
    .filter((value) => typeof value === "string" && value.trim())
    .map((value) => value.trim()).join(". ").slice(0, 1000);
}

export function recommendationPrefill(recommendation, campaign) {
  const signals = recommendation.sections?.find(({ id }) => /^lead[-_\s]?signals$/i.test(id || ""));
  const suggestedKeywords = signals?.keywords ?? recommendation.keywords;
  const candidates = [
    ...(Array.isArray(signals?.businessSearchTerms) ? signals.businessSearchTerms : []),
    ...(Array.isArray(suggestedKeywords) ? suggestedKeywords : []),
  ];
  const keywords = [...new Map(candidates
    .filter((value) => typeof value === "string")
    .map((value) => value.trim())
    .filter((value) => value.length >= 2 && value.length <= 100 && !/[,\r\n]/.test(value) && validSearchTerm(value))
    .map((value) => [key(value), value])).values()].slice(0, 20);
  const recommendedLocations = locationsFrom(signals?.businessSearchLocation);
  const overviewLocations = locationsFrom(recommendation.overview?.targetLocations);
  const location = (recommendedLocations.length ? recommendedLocations :
    overviewLocations.length ? overviewLocations : locationsFrom(campaign.targetLocations)).join("\n");

  return {
    audienceDescription: [recommendation.overview?.audience, recommendation.targetAudience]
      .find((value) => typeof value === "string" && value.trim())?.trim().slice(0, 1000)
      ?? campaignAudienceDescription(campaign),
    keywordText: keywords.join("\n"),
    location,
    maxRecords: String(Math.max(10, keywords.length)),
    notice: keywords.length
      ? "Search terms loaded from your approved recommendation. Review them and the location before starting."
      : "This recommendation has no usable search terms. Enter a business type or a search phrase to continue.",
  };
}

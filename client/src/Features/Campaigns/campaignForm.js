import { AUDIENCE_OPTIONS, CHANNEL_OPTIONS, OBJECTIVE_OPTIONS, CAMPAIGN_LIMITS as L, CAMPAIGN_TIME_ZONE, STEPS } from "./campaignConfig.js";
import { hasMeaningfulText } from "../../utils/wizardValidation.js";

/**
 * Pure form logic (no React): empty values, API <-> form conversion and validation.
 *
 * The server is the source of truth for validation (length limits, enum values, launch rules).
 * This file only repeats the quick checks that give instant feedback:
 *   - draft  (strict = false): blocks a bad name, budget or date order. A draft may be incomplete.
 *   - launch (strict = true):  also requires every field a campaign needs to run.
 * Anything the server still rejects is shown through normalizeErrors / firstStepWithError below.
 */

export const EMPTY_VALUES = Object.freeze({
  name: "",
  objective: "",
  productName: "",
  industry: "",
  description: "",
  targetLocations: [],
  audienceType: "",
  keywords: [],
  audience: "",
  interests: "",
  extraNotes: "",
  budget: "", // kept as text while typing, converted to a number in toPayload
  budgetAiSuggested: false,
  startDate: "", // "YYYY-MM-DD"
  endDate: "",
  channels: [],
});

/* ---------- API -> form ---------- */

/** Form values for a saved campaign (edit) or a brand-new one (campaign = null). */
export function fromCampaign(campaign, businessProfile) {
  if (!campaign) {
    // New campaign: pre-fill the industry from the business profile.
    return { ...EMPTY_VALUES, industry: businessProfile?.industry || "" };
  }
  return {
    name: campaign.name || "",
    objective: campaign.objective || "",
    productName: campaign.productName || "",
    industry: campaign.industry || "",
    description: campaign.description || "",
    targetLocations: [...(campaign.targetLocations || [])],
    audienceType: campaign.audienceType || "",
    keywords: [...(campaign.keywords || [])],
    audience: campaign.audience || "",
    interests: campaign.interests || "",
    extraNotes: campaign.extraNotes || "",
    budget: campaign.budget == null ? "" : String(campaign.budget),
    budgetAiSuggested: Boolean(campaign.budgetAiSuggested),
    startDate: campaign.startDate ? campaign.startDate.slice(0, 10) : "",
    endDate: campaign.endDate ? campaign.endDate.slice(0, 10) : "",
    channels: [...(campaign.channels || [])],
  };
}

/* ---------- form -> API ---------- */

/** Body for POST / PATCH /api/campaigns. `status` is "draft" or "active". Always the whole form. */
export function toPayload(values, status, wizardStep = 0) {
  const payload = {
    status,
    wizardStep,
    name: values.name.trim(),
    productName: values.productName.trim(),
    industry: values.industry.trim(),
    description: values.description.trim(),
    targetLocations: values.targetLocations,
    keywords: values.keywords,
    audience: values.audience.trim(),
    interests: values.interests.trim(),
    extraNotes: values.extraNotes.trim(),
    budget: values.budgetAiSuggested || values.budget === "" ? null : Number(values.budget),
    budgetAiSuggested: values.budgetAiSuggested,
    startDate: values.startDate || null,
    endDate: values.endDate || null,
    channels: values.channels,
  };
  // Choice fields are left out until the user picks one (the API rejects empty strings).
  if (values.objective) payload.objective = values.objective;
  if (values.audienceType) payload.audienceType = values.audienceType;
  return payload;
}

/* ---------- Validation ---------- */

const isBlank = (value) => (Array.isArray(value) ? value.length === 0 : !String(value ?? "").trim());

/** Fields that must be filled in to launch. Same messages as the server (campaign.validation.js). */
const REQUIRED_TO_LAUNCH = {
  objective: "Choose your main objective.",
  productName: "Tell us which product or offer this is for.",
  targetLocations: "Add at least one target location.",
  audienceType: "Choose who you sell to.",
  keywords: "Add at least one keyword.",
  startDate: "Choose a start date.",
  endDate: "Choose an end date.",
  channels: "Choose at least one channel.",
};

/** Today in the platform's campaign timezone, formatted as YYYY-MM-DD. */
export function campaignToday(now = new Date()) {
  const pieces = new Intl.DateTimeFormat("en-GB", {
    timeZone: CAMPAIGN_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const parts = Object.fromEntries(pieces.map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** Reject malformed/impossible calendar days such as 2026-02-30. */
export function isValidCampaignDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function minimumCampaignEndDate(startDate, today = campaignToday()) {
  const earliestStart = isValidCampaignDate(startDate) ? startDate : today;
  const nextDay = new Date(`${earliestStart}T00:00:00.000Z`);
  nextDay.setUTCDate(nextDay.getUTCDate() + 1);
  const minimum = nextDay.toISOString().split("T")[0].replace(/^\+0+/, "");
  return minimum < today ? today : minimum;
}

/** Live checks only for fields with a value. Blank required fields are checked on Next/Launch. */
export function validateBudgetAndDates(values, today = campaignToday(), existingStartDate = '') {
  const errors = {};

  if (!values.budgetAiSuggested && values.budget !== "") {
    const budget = Number(values.budget);
    if (!Number.isFinite(budget)) errors.budget = "Enter a valid budget amount.";
    else if (budget < 0) errors.budget = "Budget cannot be negative. Enter an amount greater than 0.";
    else if (budget === 0) errors.budget = "Budget must be greater than 0.";
    else if (budget > L.budgetMax) errors.budget = `Budget cannot exceed ${L.budgetMax.toLocaleString("en-US")}.`;
  }

  const validStart = !values.startDate || isValidCampaignDate(values.startDate);
  const validEnd = !values.endDate || isValidCampaignDate(values.endDate);

  if (!validStart) errors.startDate = "Enter a valid start date.";
  else if (values.startDate && values.startDate < today && values.startDate !== existingStartDate) {
    errors.startDate = "Start date cannot be in the past. Choose today or a future date.";
  }

  if (!validEnd) errors.endDate = "Enter a valid end date.";
  else if (values.endDate && values.endDate < today) {
    errors.endDate = "End date cannot be in the past. Choose a future date.";
  } else if (validStart && values.startDate && values.endDate && values.endDate <= values.startDate) {
    errors.endDate = values.endDate === values.startDate
      ? "Start date and end date cannot be the same. Choose a later end date."
      : "End date must be after the start date.";
  }

  return errors;
}

const choices = { objective: OBJECTIVE_OPTIONS, audienceType: AUDIENCE_OPTIONS, channels: CHANNEL_OPTIONS };
const textFields = { name: 2, productName: 2, industry: 2, description: 10, audience: 5, interests: 2, extraNotes: 2 };
const lists = { keywords: [L.keywords, L.keyword], targetLocations: [L.locations, L.location], channels: [CHANNEL_OPTIONS.length] };

function validateContent(field, value, strict) {
  if (choices[field] && !isBlank(value) && [value].flat().some((entry) => !choices[field].some((option) => option.value === entry))) {
    return "Choose a valid option.";
  }
  if (lists[field]) {
    const [maxItems, maxChars] = lists[field];
    if (value.length > maxItems) return `You can add up to ${maxItems} entries.`;
    if (maxChars && value.some((entry) => !entry.trim() || entry.trim().length > maxChars)) {
      return `Each entry must contain 1 to ${maxChars} characters.`;
    }
    if (strict && maxChars && value.some((entry) => !hasMeaningfulText(entry))) return "Remove entries that lack meaningful text.";
    if (strict && new Set(value.map((entry) => entry.trim().toLowerCase())).size !== value.length) return "Remove duplicate entries.";
  }
  if (textFields[field] && !isBlank(value)) {
    if (value.trim().length > L[field]) return `Maximum ${L[field]} characters allowed.`;
    if (strict && !hasMeaningfulText(value, textFields[field])) {
      return field === "audience" ? "Describe your audience, for example Students or New parents." : "Enter meaningful text for this field.";
    }
  }
}

function validateFields(fields, values, strict, existingStartDate = '') {
  const errors = {};
  const liveErrors = validateBudgetAndDates(values, campaignToday(), existingStartDate);
  for (const field of fields) {
    const required = strict && isBlank(values[field]) ? REQUIRED_TO_LAUNCH[field] : undefined;
    const message = required || liveErrors[field]
      || (strict && field === "name" && values.name.trim().length < 2
        ? "Enter a campaign name (2+ characters)." : validateContent(field, values[field], strict));
    if (message) errors[field] = message;
  }
  return errors;
}

const ALL_FIELDS = STEPS.flatMap((step) => step.fields);

/** "Next" button: the current step must be complete. */
export const validateStep = (stepId, values, existingStartDate) =>
  validateFields(STEPS.find((s) => s.id === stepId).fields, values, true, existingStartDate);

/** "Save as draft": only blocks invalid values. */
export const validateDraft = (values) => validateFields(ALL_FIELDS, values, false);

/** "Launch": everything is required. */
export const validateLaunch = (values, existingStartDate) => validateFields(ALL_FIELDS, values, true, existingStartDate);

/* ---------- Error helpers ---------- */

/** Server keys like "targetLocations.0" -> "targetLocations". */
export const normalizeErrors = (raw = {}) =>
  Object.fromEntries(Object.entries(raw).map(([key, message]) => [key.split(".")[0], message]));

/** Index of the earliest wizard step that contains an error (null when none). */
export function firstStepWithError(errors) {
  const indexes = Object.keys(errors)
    .map((field) => STEPS.findIndex((step) => step.fields.includes(field)))
    .filter((index) => index >= 0);
  return indexes.length ? Math.min(...indexes) : null;
}

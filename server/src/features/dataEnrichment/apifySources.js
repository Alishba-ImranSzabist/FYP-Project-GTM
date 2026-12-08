export const apifySources = {
  maps: { name: "Google Maps", actorId: "nwua9Gu5YrADL7ZDj" },
  instagram: { name: "Instagram", actorId: "shu8hvrXbJbY3Eb9W" },
  web: { name: "Public web", actorId: "nFJndFXA5zjCTuudP" },
  linkedin: {
    name: "LinkedIn",
    actorId: "harvestapi~linkedin-company-search",
    fallbackActorIds: ["deepmine~linkedin-company-search"],
  },
};

export function buildFallbackInput(actor, input) {
  if (["C9BSvYBzjY6mUa7C8", "glasswing~google-maps-scraper"].includes(actor)) {
    return { ...input, countryCode: "pk", maxItems: input.searchStringsArray.length * input.maxCrawledPlacesPerSearch };
  }
  if (actor === "deepmine~linkedin-company-search") {
    return {
      searchKeywords: [input.searchQuery],
      searchLocation: input.locations[0],
      maxResultsPerSearch: input.maxItems,
    };
  }
  return input;
}

export async function startWithFallback(actors, input, start, canFallback = () => false) {
  const capacityErrors = new Set(["concurrent-runs-limit-exceeded", "actor-memory-limit-exceeded"]);
  for (let index = 0; index < actors.length; index += 1) {
    const actorId = actors[index];
    const actorInput = buildFallbackInput(actorId, input);
    try {
      return {
        actorId,
        actorIndex: index,
        input: actorInput,
        data: await start(actorId, actorInput),
      };
    } catch (error) {
      if (error && typeof error === "object") error.actorId = actorId;
      if ((!capacityErrors.has(error?.providerErrorType) && !canFallback(error)) || index === actors.length - 1) {
        throw error;
      }
    }
  }
  throw new Error("No Apify actor is configured for this source.");
}

export function buildActorInputs(source, batches, location) {
  const local = location.replace(/,?\s*\bPakistan$/i, "").trim();
  const target = [local, "Pakistan"].filter(Boolean).join(", ");
  const city = local.split(",").map((part) => part.trim()).filter(Boolean).at(-1);
  const cityTarget = [city, "Pakistan"].filter(Boolean).join(", ");
  if (source === "maps") {
    return batches.map(({ keywords, limit }) => ({
      searchStringsArray: keywords, locationQuery: target, maxCrawledPlacesPerSearch: limit, language: "en",
    }));
  }
  if (source === "web") {
    return [{
      queries: batches.flatMap(({ keywords }) => keywords.map((keyword) => `${keyword} ${target}`)).join("\n"),
      maxPagesPerQuery: Math.min(10, Math.max(...batches.map(({ limit }) => Math.ceil(limit / 10)))),
      countryCode: "pk",
    }];
  }
  return batches.flatMap(({ keywords, limit }) => keywords.map((keyword) => source === "instagram"
    ? { resultsType: "details", searchType: "user", search: `${keyword} ${target}`, searchLimit: Math.min(250, Math.max(3, limit)) }
    : { scraperMode: "full", searchQuery: keyword, locations: [cityTarget], maxItems: limit }));
}

const foreignLocation = /\b(india|indian|gachibowli|jubilee hills|secunderabad|delhi|mumbai|bengaluru|bangalore|dubai|uae|united arab emirates|united kingdom|united states|usa|canada|australia|bangladesh|afghanistan|saudi arabia|malaysia|taiwan|indonesia|purwokerto|spain|turkey|türkiye)\b|台灣|台湾/i;
const text = (value) => typeof value === "string" ? value.trim() : "";
const pakistanCountry = (value) => ["PK", "PAKISTAN"].includes(text(value).toUpperCase());

export function hasForeignLocation(location) {
  return location.split(",").some((part) => {
    const match = text(part).match(foreignLocation);
    return match?.[0].length === text(part).length;
  });
}

const genericTitle = /^(map|maps|google maps|directions|search results|google search|home|homepage)$/i;
const ignoredTerms = new Set(["custom", "branded", "supplier", "suppliers", "company", "companies", "business", "businesses", "best", "near", "the", "and", "for", "pakistan", "online", "price", "delivery", "buy"]);
const tokens = (value) => text(value).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const publicEmail = (item) => [
  item.email, item.emailAddress, item.businessEmail, item.contactEmail,
  ...(Array.isArray(item.emails) ? item.emails.map((entry) => typeof entry === "string" ? entry : entry?.email) : []),
].map(text).find((value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) || "";
const publicPhone = (item) => [
  item.phone, item.phone?.number, item.phoneNumber, item.phoneUnformatted, item.telephone, item.primaryPhone?.number,
].map((value) => typeof value === "number" ? String(value) : text(value)).find(Boolean) || "";
export const splitLocations = (value) => [...new Map(value.split(/\r?\n/).map(text).filter(Boolean)
  .map((location) => [tokens(location.replace(/,?\s*\bPakistan$/i, "")).join(" "), location])).values()];

function containsPlace(evidence, place) {
  const phrase = tokens(place).join(" ");
  return Boolean(phrase) && ` ${tokens(evidence).join(" ")} `.includes(` ${phrase} `);
}

export const locationParts = (target) => target.split(",").map(text).filter((part) => part && !pakistanCountry(part));

export function matchesTargetLocation(evidence, target, verifiedCountry = false) {
  const parts = locationParts(target);
  return parts.length > 0 && (verifiedCountry || !foreignLocation.test(evidence)) &&
    parts.every((part) => containsPlace(evidence, part));
}

export function normalizeMapBusinesses(items, limit, targetLocation = "", safeUrl, stats) {
  const businesses = new Map();
  const targets = splitLocations(targetLocation);
  if (stats) stats.raw = items.length;
  for (const item of items) {
    const name = typeof item?.title === "string" ? item.title.trim() : "";
    const profileUrl = safeUrl(item?.url);
    if (!name || !profileUrl || item.countryCode !== "PK") continue;
    const location = item.address || [item.street, item.city].filter(Boolean).join(", ") || "";
    const confirmed = targets.filter((target) => matchesTargetLocation(location, target, true) ||
      (item.city && matchesTargetLocation(`${location}, ${item.city}`, target, true)));
    if (targets.length && !confirmed.length) continue;
    const sourceId = item.placeId || profileUrl;
    if (businesses.has(sourceId)) {
      if (stats) stats.duplicates += 1;
      continue;
    }
    businesses.set(sourceId, {
      sourceId, name, profileUrl,
      website: safeUrl(item.website),
      sourceEmail: publicEmail(item),
      sourcePhone: publicPhone(item),
      location,
      locationMatch: confirmed.some((target) => locationParts(target).length > 1) ? "area"
        : confirmed.length ? "city" : undefined,
    });
    if (!stats && businesses.size >= limit) break;
  }
  if (stats) stats.skipped = items.length - stats.duplicates - businesses.size;
  return [...businesses.values()].slice(0, limit);
}

const singular = (word) => word.replace(/ies$/, "y").replace(/(?<=.{3})s$/, "");

function relevanceTerms(keywords, location) {
  const excluded = new Set([...ignoredTerms, ...tokens(location)]);
  return keywords.map((keyword) => [...new Set(tokens(keyword)
    .filter((word) => word.length > 2 && !excluded.has(word)).map(singular))]).filter((terms) => terms.length);
}

export function normalizeSourceBusinesses(source, rows, limit, safeUrl, keywords = [], targetLocation = "", stats) {
  const items = source === "web" ? rows.flatMap((row) =>
    Array.isArray(row?.organicResults) ? row.organicResults : []) : rows;
  if (stats) stats.raw = items.length;
  const terms = relevanceTerms(keywords, targetLocation);
  const targets = splitLocations(targetLocation);
  const businesses = new Map();

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const username = text(item.username);
    if (source === "instagram" && (item.private || item.isPrivate || !/^[\w.]+$/.test(username))) continue;
    const name = text(item.fullName || item.name || item.title || username);
    const profileUrl = safeUrl(source === "instagram" ? `https://www.instagram.com/${username}/` : item.linkedinUrl || item.url);
    if (!name || !profileUrl) continue;
    if (source === "instagram" || source === "web") {
      const hostname = new URL(profileUrl).hostname;
      if (genericTitle.test(name) || (source === "web" && (/^maps\.google\./i.test(hostname) ||
          (/^(www\.)?google\./i.test(hostname) && new URL(profileUrl).pathname.startsWith("/maps"))))) continue;
      const evidence = [name, username.replace(/[_.]/g, " "), item.businessCategoryName, item.biography, item.description, item.snippet].map(text).join(" ");
      const words = new Set(tokens(evidence).map(singular));
      if (terms.length && !terms.some((group) => group.filter((word) => words.has(word)).length >= Math.min(2, group.length))) continue;
    }
    const places = (Array.isArray(item.locations) ? item.locations : []).filter((place) => place && typeof place === "object");
    const countries = [item.countryCode, ...places.map((place) => place.parsed?.countryCode || place.country)]
      .map((value) => text(value).toUpperCase()).filter(Boolean);
    const locationLabel = text(item.location || item.headquarters);
    const locationEvidence = [name, locationLabel, item.biography, item.description, item.snippet].map(text).join(" ");
    const hasPakistanLabel = /\bPakistan\b/i.test(locationLabel);
    const inPakistan = countries.some(pakistanCountry) || (!countries.length && hasPakistanLabel && !foreignLocation.test(locationLabel));
    const website = safeUrl(source === "web" ? profileUrl : item.website || item.externalUrl);
    const foreignDomain = website && new URL(website).hostname.endsWith(".in");
    if (!inPakistan && (countries.length || foreignDomain || foreignLocation.test(locationEvidence))) continue;

    const addresses = places.filter((place) => {
      const country = place.parsed?.countryCode || place.country;
      return !country || pakistanCountry(country);
    }).map((place) => [place.line1, place.line2, place.parsed?.text || place.parsed?.city || place.city]
      .map(text).filter(Boolean).join(", "));
    const candidates = source === "linkedin"
      ? [...addresses, locationLabel]
      : [locationLabel, ...addresses, ...(source === "instagram"
        ? [text(item.biography)]
        : [text(item.description), text(item.snippet)])];
    const confirmed = targets.filter((target) => candidates.some((evidence) =>
      matchesTargetLocation(evidence, target)));
    if (targets.length && !confirmed.length) continue;
    const location = addresses.find((address) => confirmed.some((target) =>
      matchesTargetLocation(address, target))) || locationLabel;
    const branches = source === "linkedin" ? places.map((place) => {
      const country = place.parsed?.countryCode || place.country;
      const address = [place.line1, place.line2, place.parsed?.text ||
        [place.city, place.geographicArea, place.country].map(text).filter(Boolean).join(", ")]
        .map(text).filter(Boolean).join(", ");
      const matches = country && !pakistanCountry(country) ? [] : targets.filter((target) =>
        matchesTargetLocation(address, target, pakistanCountry(country)));
      return { address, matches, headquarters: place.headquarter === true };
    }) : undefined;
    const sourceId = text(String(item.id ?? "")) || profileUrl;
    if (businesses.has(sourceId)) {
      if (stats) stats.duplicates += 1;
      continue;
    }
    businesses.set(sourceId, {
      sourceId, name, profileUrl, location,
      website, sourceEmail: publicEmail(item), sourcePhone: publicPhone(item), branches,
      needsReview: !confirmed.length,
      locationMatch: confirmed.some((target) => locationParts(target).length > 1) ? "area"
        : confirmed.length ? "city" : undefined,
    });
  }
  if (stats) stats.skipped = stats.raw - stats.duplicates - businesses.size;
  return [...businesses.values()].sort((left, right) => Number(left.needsReview) - Number(right.needsReview)).slice(0, limit);
}


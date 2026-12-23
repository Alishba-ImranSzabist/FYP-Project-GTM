import { createHash } from "node:crypto";
import { hasForeignLocation, matchesTargetLocation, normalizeSourceBusinesses } from "../dataEnrichment/apifySources.js";

const pakistanPlaces = /\b(?:pakistan|karachi|lahore|islamabad|rawalpindi|faisalabad|multan|peshawar|quetta|hyderabad|sukkur|sialkot|gujranwala|bahawalpur)\b/i;
const foreignPlaces = /\b(?:united kingdom|united states|usa|uk|london|new york|canada|australia|india|dubai|uae)\b/i;

export function hasPakistanEvidence(evidence, locations = []) {
  return !foreignPlaces.test(evidence) && (pakistanPlaces.test(evidence) ||
    locations.some((location) => !hasForeignLocation(location) && matchesTargetLocation(evidence, location)));
}

const MAX_QUERIES = 5;
const MAX_PAGES_PER_QUERY = 1;
const MAX_RESULTS = 1000;
const intentPattern = /\b(?:hire|hiring|hired|need|needs|needed|looking for|seeking|wanted|require|requires|required|freelancer|freelancing|job opening|request for proposal)\b/i;
const ignoredTerms = new Set([
  "and", "for", "from", "with", "service", "services", "the", "your", "near",
  "pakistan", "remote", "work",
]);
const trackingParameters = /^(?:utm_.+|fbclid|gclid|dclid|mc_cid|mc_eid)$/i;

const text = (value, max = 500) => typeof value === "string" ? value.trim().slice(0, max) : "";
const tokens = (value) => text(value, 2000).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const singular = (word) => word.replace(/ies$/, "y").replace(/(?<=.{3})s$/, "");

export function readOpportunitySource({ name, quote, organizationName, sourceDetails }, item = {}) {
  const evidence = [name, quote].filter(Boolean).join("\n");
  const emailPattern = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
  const profilePattern = /^https:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[a-z0-9_%.-]+(?:[/?#]|$)/i;
  const email = sourceDetails?.email || [item.email, item.contactEmail, evidence]
    .map((value) => text(value, 5000).match(emailPattern)?.[0]).find(Boolean) || "";
  const structuredPhone = [item.phone, item.phoneNumber, item.contactPhone]
    .map((value) => text(value, 40)).find((value) => /^\+?[\d ().-]{7,24}$/.test(value) &&
      /^\d{7,15}$/.test(value.replace(/\D/g, "")));
  const phone = sourceDetails?.phone || structuredPhone ||
    evidence.match(/(?:^|[^\w+])((?:\+92[\s-]?|0)3\d{2}[\s-]?\d{7})(?![\w-])/m)?.[1] ||
    evidence.match(/\b(?:phone|tel|call|whatsapp|contact)\s*[:–-]?\s*(\+?\d(?:[\d ()-]{6,18}\d))(?!\d)/i)?.[1] || "";
  const profileUrl = sourceDetails?.profileUrl || [item.linkedinUrl, item.profileUrl]
    .map((value) => text(value, 2048)).find((value) => profilePattern.test(value)) ||
    evidence.match(/https:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[a-z0-9_%.-]+/i)?.[0] || "";
  const personName = sourceDetails?.personName || [
    item.authorName, item.posterName, item.contactName, item.personName,
  ].map((value) => text(value, 160)).find(Boolean) || "";
  const sourceOrganization = (organizationName || sourceDetails?.organizationName ||
    evidence.match(/\b(?:company|employer|organization)\s*:\s*([^\n|;,.]{3,100})/i)?.[1]?.trim() ||
    name?.match(/^\s*([\p{L}\p{N}][\p{L}\p{N} &'’-]{2,79}?)\s+is\s+hiring\b/iu)?.[1]?.trim() ||
    evidence.match(/\b([\p{Lu}][\p{L}&'-]*(?:\s+[\p{Lu}][\p{L}&'-]*){0,3}\s+(?:Hospital|University|Limited|Pvt\.?\s+Ltd\.?))\b/u)?.[1] || "")
    .replace(/^(?:(?:senior|junior|manager|software|application|developer|engineer|hiring)\s+)+(?=\S+\s+(?:Hospital|University)\b)/i, "");
  return {
    email,
    phone,
    profileUrl,
    personName,
    organizationName: sourceOrganization,
    emailSource: sourceDetails?.emailSource || (email ? "Original listing" : ""),
    emailUrl: sourceDetails?.emailUrl || "",
    phoneSource: sourceDetails?.phoneSource || (phone ? "Original listing" : ""),
    phoneUrl: sourceDetails?.phoneUrl || "",
  };
}

function serviceTerms(service) {
  const source = [
    ...(Array.isArray(service?.keywords) ? service.keywords : []),
    service?.name,
    service?.category === "other" ? service?.customCategory : service?.category,
  ];
  return [...new Set(source.flatMap((value) => tokens(value)
    .map(singular).filter((word) => word.length > 2 && !ignoredTerms.has(word))))].slice(0, 20);
}

function cleanQueryTerm(value) {
  return text(value, 60).replace(/["\r\n()|]/g, " ").replace(/\s+/g, " ").trim();
}

function cleanLocation(value) {
  return cleanQueryTerm(value);
}

export function buildOpportunityQueries(service) {
  const serviceName = cleanQueryTerm(service?.name?.split(/\s+for\s+/i)[0]);
  const keywords = (Array.isArray(service?.keywords) ? service.keywords : []).map(cleanQueryTerm).filter(Boolean);
  const terms = [...new Map([serviceName, ...keywords].filter(Boolean)
    .map((term) => [term.toLowerCase(), term])).values()];
  const locations = [...new Set((Array.isArray(service?.locations) ? service.locations : [])
    .map(cleanLocation).filter((location) => location && !/^remote$/i.test(location)))];
  const targets = locations.length ? locations : [""];
  const queries = [];
  for (const term of terms) {
    for (const location of targets) {
      const suffix = location ? ` "${location}"` : "";
      queries.push(`${term} (hiring OR "looking for" OR freelance)${suffix}`);
      if (queries.length === MAX_QUERIES - 1) break;
    }
    if (queries.length === MAX_QUERIES - 1) break;
  }
  if (terms.length) {
    const location = targets[0] ? ` "${targets[0]}"` : "";
    queries.push(`site:facebook.com ${terms[0]} (hiring OR "looking for")${location}`);
  }
  return queries;
}

export function buildGoogleSearchInput(queries, maxRecords) {
  if (!Array.isArray(queries) || queries.length < 1 || queries.length > MAX_QUERIES ||
    queries.some((query) => typeof query !== "string" || !query.trim() || query.length > 240)) {
    throw new TypeError("Google Search requires between 1 and 5 validated queries.");
  }
  return {
    queries: queries.join("\n"),
    maxPagesPerQuery: maxRecords
      ? Math.min(100, Math.ceil(maxRecords / (queries.length * 10)))
      : MAX_PAGES_PER_QUERY,
    countryCode: "pk",
    languageCode: "en",
  };
}

export function buildOpportunityLinkedInInput(service, limit) {
  const target = service.name.split(/\s+for\s+/i)[1] || service.targetMarket?.[0] || service.keywords?.[0] || service.name;
  const cities = [...new Set((service.locations || []).filter((location) => !/^remote$/i.test(location))
    .map((location) => location.split(",").map((part) => part.trim()).filter((part) => part && !/^pakistan$/i.test(part)).at(-1))
    .filter(Boolean))];
  return {
    scraperMode: "full",
    searchQuery: cleanQueryTerm(target) || "business",
    locations: cities.length ? cities.map((city) => `${city}, Pakistan`) : ["Pakistan"],
    maxItems: limit,
  };
}

export function buildOpportunityInstagramInput(service, limit, fallback = false) {
  const { searchQuery, locations } = buildOpportunityLinkedInInput(service, limit);
  if (fallback) {
    const keyword = cleanQueryTerm(service.keywords?.[0] || service.name);
    return {
      resultsType: "reels",
      search: locations.map((location) => `${keyword} ${location.replace(/,/g, "")}`).join(", "),
      resultsLimit: Math.max(1, Math.ceil(limit / locations.length)),
      maxResults: limit,
    };
  }
  const location = locations.length === 1 ? locations[0].replace(/,/g, "") : "Pakistan";
  return { resultsType: "details", search: `${searchQuery} ${location}`, searchType: "user", searchLimit: Math.min(250, limit) };
}

export function limitOpportunitySources(results, limit) {
  if (results.length <= limit) return results;
  const groups = new Map();
  for (const result of results) {
    const source = result.source || "Google Search";
    if (!groups.has(source)) groups.set(source, []);
    groups.get(source).push(result);
  }
  const selected = new Set();
  for (let index = 0; index < results.length && selected.size < limit; index += 1) {
    for (const group of groups.values()) {
      if (group[index]) selected.add(group[index].id);
      if (selected.size === limit) break;
    }
  }
  return results.filter(({ id }) => selected.has(id));
}

export function normalizeInstagramOpportunities(rows, service, limit, fallback = false) {
  const targets = (service.locations || []).filter((location) => !/^(remote|pakistan)$/i.test(location));
  if (fallback) {
    const posts = rows.filter((row) => /^https:\/\/(?:www\.)?instagram\.com\/(?:p|reel)\/[\w-]+(?:[/?#]|$)/i.test(row?.url || "") &&
      !row.private && !row.isPrivate && typeof row.caption === "string" && row.caption.trim() &&
      (!targets.length || targets.some((target) => matchesTargetLocation(`${row.caption} ${row.locationName || ""}`, target))));
    const normalized = normalizeOpportunityResults(posts.map((row) => ({
      url: row.url, title: row.caption.trim().split(/\r?\n/)[0],
      description: [row.caption, row.locationName].filter(Boolean).join("\n"),
      location: row.locationName, publishedAt: row.timestamp,
      contactName: row.contactName || row.personName, email: row.contactEmail, phone: row.contactPhone,
    })), service, limit);
    normalized.stats.invalidSkipped += rows.length - posts.length;
    return { ...normalized, results: normalized.results.map((result) => ({ ...result, source: "Instagram" })) };
  }
  const { searchQuery } = buildOpportunityLinkedInInput(service, limit);
  const stats = { duplicates: 0, skipped: 0 };
  const profiles = rows.filter((row) => row && typeof row === "object").map((row) => ({
    ...row,
    biography: row.biography || row.bio,
    externalUrl: row.externalUrl || row.external_url,
    private: row.private === true || row.isPrivate === true || row.is_private === true,
  })).filter((row) => {
    const evidence = [row.biography, row.location, row.fullName].filter(Boolean).join(" ");
    const website = canonicalPublicUrl(row.website || row.externalUrl);
    return targets.length || hasPakistanEvidence(evidence) ||
      (website && !hasForeignLocation(evidence) && new URL(website).hostname.endsWith(".pk"));
  });
  const normalized = normalizeSourceBusinesses("instagram", profiles, profiles.length || 1,
    canonicalPublicUrl, [searchQuery], targets.join("\n"), stats);
  const profilesByUrl = new Map(profiles.map((row) => [
    canonicalPublicUrl(`https://www.instagram.com/${text(row.username)}/`), row,
  ]));
  const unique = new Map();
  for (const item of normalized) {
    if (unique.has(item.profileUrl)) {
      stats.duplicates += 1;
      continue;
    }
    const profile = profilesByUrl.get(item.profileUrl);
    unique.set(item.profileUrl, {
      id: createHash("sha256").update(item.profileUrl).digest("hex").slice(0, 24),
      name: item.name.slice(0, 300),
      handle: "instagram.com",
      domain: "instagram.com",
      source: "Instagram",
      sourceUrl: item.profileUrl,
      organizationName: item.name.slice(0, 160),
      companyWebsite: item.website,
      companyWebsiteSource: item.website ? "Instagram profile" : "",
      sourceDetails: readOpportunitySource({ quote: profile?.biography }, {
        email: item.sourceEmail, phone: item.sourcePhone, personName: profile?.contactName || profile?.personName,
      }),
      location: item.location.slice(0, 120),
      category: "Instagram prospect",
      match: 50,
      tier: "low",
      reason: ["Public profile matches the service's target market. Check whether it needs the service."],
    });
  }
  return { results: [...unique.values()].slice(0, limit), stats: {
    duplicates: stats.duplicates, incomplete: [...unique.values()].filter((item) => !item.companyWebsite || !item.location).length,
    invalidSkipped: stats.skipped + rows.length - profiles.length,
  } };
}

export function normalizeLinkedInOpportunities(rows, service, limit) {
  const targets = (service.locations || []).filter((location) => !/^(remote|pakistan)$/i.test(location));
  const publicUrl = (value) => {
    const company = typeof value === "string" && value.match(/^https:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/(company|showcase)\/([\w%-]+)(?:[/?#]|$)/i);
    return company ? `https://www.linkedin.com/${company[1].toLowerCase()}/${company[2].toLowerCase()}` : canonicalPublicUrl(value);
  };
  const stats = { duplicates: 0, skipped: 0 };
  const businesses = normalizeSourceBusinesses("linkedin", rows, rows.length, publicUrl, [], targets.join("\n"), stats);
  const unique = new Map();
  for (const business of businesses) {
    if (!/^https:\/\/www\.linkedin\.com\/(?:company|showcase)\//.test(business.profileUrl) ||
      (!targets.length && !hasPakistanEvidence([business.location, ...business.branches.map(({ address }) => address)].join(" ")))) {
      stats.skipped += 1;
      continue;
    }
    if (unique.has(business.profileUrl)) {
      stats.duplicates += 1;
      continue;
    }
    unique.set(business.profileUrl, {
      id: createHash("sha256").update(business.profileUrl).digest("hex").slice(0, 24),
      name: business.name.slice(0, 300),
      handle: "linkedin.com",
      domain: "linkedin.com",
      source: "LinkedIn",
      sourceUrl: business.profileUrl,
      organizationName: business.name.slice(0, 160),
      companyWebsite: canonicalPublicUrl(business.website),
      companyWebsiteSource: business.website ? (business.profileUrl.includes("/showcase/") ? "LinkedIn Showcase page" : "LinkedIn company page") : "",
      sourceDetails: readOpportunitySource({}, { phone: business.sourcePhone, email: business.sourceEmail }),
      location: business.location.slice(0, 120),
      category: "Company prospect",
      match: 50,
      tier: "low",
      reason: ["Company found via LinkedIn search. Check whether it needs your service."],
    });
  }
  return { results: [...unique.values()].slice(0, limit), stats: { duplicates: stats.duplicates, incomplete: 0, invalidSkipped: stats.skipped } };
}

function isPrivateIpv4(hostname) {
  const parts = hostname.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  return parts[0] === 0 || parts[0] === 10 || parts[0] === 127 ||
    (parts[0] === 169 && parts[1] === 254) ||
    (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
    (parts[0] === 192 && parts[1] === 168) ||
    (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127);
}

export function canonicalPublicUrl(value) {
  if (typeof value !== "string" || value.length > 2048) return "";
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      !host.includes(".") || host.startsWith("[") || host === "localhost" ||
      host.endsWith(".localhost") || host.endsWith(".local") || isPrivateIpv4(host) ||
      (url.port && !["80", "443"].includes(url.port)) ||
      /(^|\.)linkedin\.com$/i.test(host) || /(^|\.)google\.[a-z.]+$/i.test(host)) return "";

    url.hostname = host;
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (trackingParameters.test(key)) url.searchParams.delete(key);
    }
    return url.href;
  } catch {
    return "";
  }
}

export function searchItems(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) => {
    if (Array.isArray(row?.organicResults)) return row.organicResults;
    if (row && typeof row === "object" && ("url" in row || "link" in row)) return [row];
    return [];
  });
}

function locationMatches(evidence, locations) {
  const evidenceTokens = ` ${tokens(evidence).join(" ")} `;
  return locations.some((location) => {
    const phrase = tokens(location.split(",")[0]).join(" ");
    return phrase && evidenceTokens.includes(` ${phrase} `);
  });
}

// Match known job-board search routes without filtering employer careers pages.
export function isJobBoardSearch(sourceUrl) {
  let parsed;
  try { parsed = new URL(sourceUrl); } catch { return false; }
  const { hostname, pathname, searchParams } = parsed;
  const on = (domain) => hostname === domain || hostname.endsWith(`.${domain}`);
  if (on("indeed.com")) {
    return /^\/(?:jobs|q-[^/]+\.html|l-[^/]+\.html)\/?$/i.test(pathname) &&
      !searchParams.has("vjk") && !searchParams.has("jk");
  }
  if (on("jooble.org")) return /^\/jobs(?:[-/]|$)/i.test(pathname);
  if (on("glassdoor.com")) {
    if (/^\/explore\/(?:top-|browse-)/i.test(pathname)) return true;
    if (/^\/job\//i.test(pathname)) {
      return !/\.htm$/i.test(pathname) || /(?:-jobs|[-_]SRCH[^/]*)\.htm$/i.test(pathname);
    }
  }
  return false;
}

export function normalizeOpportunityResults(rows, service, maxRecords = 50) {
  const stats = { duplicates: 0, incomplete: 0, invalidSkipped: 0 };
  const unique = new Map();
  const terms = serviceTerms(service);
  const requestedLocations = (Array.isArray(service?.locations) ? service.locations : [])
    .map(cleanLocation).filter(Boolean);
  const locations = requestedLocations
    .filter((location) => !/^remote$/i.test(location));
  const remoteAvailable = requestedLocations.some((location) => /^remote$/i.test(location));

  for (const item of searchItems(rows)) {
    const title = text(item?.title || item?.name, 300);
    const url = canonicalPublicUrl(item?.url || item?.link);
    if (!title || !url || isJobBoardSearch(url)) {
      stats.invalidSkipped += 1;
      continue;
    }

    const domain = new URL(url).hostname;
    const key = url.toLowerCase();
    if (unique.has(key)) {
      stats.duplicates += 1;
      continue;
    }

    const snippet = text(item?.description || item?.snippet || item?.text, 1200);
    const evidence = `${title} ${snippet}`;
    const country = text(item?.countryCode || item?.country).toLowerCase();
    const listedLocation = text(item?.location);
    if ((country && !["pk", "pakistan", "pak"].includes(country)) ||
      hasForeignLocation(listedLocation) ||
      (!country && !domain.endsWith(".pk") && !hasPakistanEvidence(`${evidence} ${listedLocation}`, locations))) {
      stats.invalidSkipped += 1;
      continue;
    }
    const normalizedTokens = new Set(tokens(evidence).map(singular));
    const matchedTerms = terms.filter((term) => normalizedTokens.has(term));
    if (!intentPattern.test(evidence) || !matchedTerms.length) {
      stats.invalidSkipped += 1;
      continue;
    }

    const matchedLocation = locations.find((location) => locationMatches(evidence, [location]));
    const locationMatched = !locations.length || Boolean(matchedLocation);
    const posted = text(item?.dateText || item?.date || item?.publishedAt, 80);
    if (!snippet || !posted || (locations.length && !matchedLocation)) stats.incomplete += 1;
    const match = Math.min(60, matchedTerms.slice(0, 3).length * 20) +
      25 + (locationMatched ? 15 : 0);
    const category = "Service request";
    const organizationName = text(item?.companyName || item?.employerName || item?.organizationName, 160);
    const companyWebsite = canonicalPublicUrl(item?.companyWebsite || item?.employerWebsite || "");
    const id = createHash("sha256").update(url).digest("hex").slice(0, 24);
    const reason = [
      `Matches your service${matchedTerms.length > 1 ? " keywords" : " keyword"}: ${matchedTerms.slice(0, 3).join(", ")}.`,
      "The post contains a hiring or service-request phrase.",
      locationMatched && locations.length ? "Matches a requested service location." : "",
    ].filter(Boolean);

    unique.set(key, {
      id,
      name: title,
      handle: domain,
      sourceUrl: url,
      source: "Google Search",
      domain,
      organizationName,
      companyWebsite,
      sourceDetails: readOpportunitySource({
        name: title,
        quote: text(item?.description || item?.snippet || item?.text, 4000),
        organizationName,
      }, item),
      posted,
      category,
      location: matchedLocation?.split(",")[0] ||
        (remoteAvailable ? "Remote" : locations.length ? "Not verified" : "Not specified"),
      match,
      tier: match >= 80 ? "high" : match >= 60 ? "medium" : "low",
      tags: [...new Set([...matchedTerms.slice(0, 4), category])],
      quote: snippet || "No search snippet was provided. Review the source before contacting.",
      reason,
      saved: false,
      contact: null,
    });

  }

  return { results: [...unique.values()].slice(0, maxRecords), stats };
}

export const opportunitySearchLimits = Object.freeze({
  maxQueries: MAX_QUERIES,
  maxPagesPerQuery: MAX_PAGES_PER_QUERY,
  maxResults: MAX_RESULTS,
});

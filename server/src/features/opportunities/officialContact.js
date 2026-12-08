import { lookup as dnsLookup } from "node:dns/promises";
import https from "node:https";
import { isIP } from "node:net";
import { env } from "../../config/env.js";
import { ApiError } from "../../utils/ApiError.js";
import { businessDomain } from "../dataEnrichment/apollo.js";
import { apify } from "../dataEnrichment/dataEnrichment.service.js";
import { startWithFallback } from "../dataEnrichment/apifySources.js";
import { buildGoogleSearchInput, canonicalPublicUrl, hasPakistanEvidence, isJobBoardSearch } from "./opportunity.discovery.js";

const excludedHosts = [
  "facebook.com", "instagram.com", "linkedin.com", "youtube.com", "tiktok.com",
  "google.com", "yelp.com", "justdial.com", "yellowpages.com", "olx.com",
  "indeed.com", "glassdoor.com", "tripadvisor.com", "pakbiz.com",
  "expertini.com", "jooble.org", "talent.com", "rozee.pk", "mustakbil.com",
];
const companyNoise = new Set([
  "and", "application", "company", "for", "hospital", "inc", "limited", "ltd",
  "manager", "official", "pvt", "services", "software", "the", "website",
]);
const contactPagePattern = /\b(?:about|contact|connect|directory|staff|team)\b/i;
const maxPageBytes = 1_000_000;

const isExcludedHost = (host) => excludedHosts.some((domain) =>
  host === domain || host.endsWith(`.${domain}`));

export function isEmployerWebsite(url) {
  const domain = businessDomain(url);
  return Boolean(domain && !isExcludedHost(domain) && !isIP(domain) &&
    !/\.(?:uk|us|in|ca|au|ae)$/.test(domain));
}
const words = (value) => String(value || "").normalize("NFKC").toLowerCase()
  .match(/[\p{L}\p{N}]+/gu) || [];

export function selectOfficialWebsite(rows, companyName) {
  const companyWords = words(companyName);
  const requiredTerms = [...new Set(companyWords.filter((word) =>
    word.length > 2 && !companyNoise.has(word)))];
  if (!requiredTerms.length) return { status: "needs-review", candidates: [] };
  const items = Array.isArray(rows) ? rows.flatMap((row) =>
    Array.isArray(row?.organicResults) ? row.organicResults :
      row && typeof row === "object" && (row.url || row.link) ? [row] : []) : [];
  const candidates = items.flatMap((item) => {
    const website = canonicalPublicUrl(item.url || item.link);
    if (!website) return [];
    const domain = businessDomain(website);
    if (!isEmployerWebsite(website)) return [];
    const evidence = `${item.title || ""} ${item.description || item.snippet || ""} ${domain}`;
    if (!domain.endsWith(".pk") && !hasPakistanEvidence(evidence)) return [];
    const evidenceTerms = new Set(words(evidence));
    const matched = requiredTerms.filter((term) => evidenceTerms.has(term));
    const companyKey = companyWords.join("");
    const domainKey = words(domain.replace(/\.(?:(?:com|org|net|edu|gov)\.)?pk$/, "").split(".").at(-1)).join("");
    const exactPakistanDomain = domain.endsWith(".pk") && companyKey === domainKey;
    const score = matched.length / requiredTerms.length;
    if (matched.length < Math.ceil(requiredTerms.length / 2)) return [];
    return [{
      website: new URL(website).origin,
      title: typeof item.title === "string" ? item.title.trim().slice(0, 200) : "",
      score,
      exactPakistanDomain,
      matchedTerms: matched,
    }];
  }).sort((a, b) => Number(b.exactPakistanDomain) - Number(a.exactPakistanDomain) || b.score - a.score);
  if (!candidates.length) return { status: "not-found", candidates: [] };
  const top = candidates[0];
  const similarlyRanked = candidates.filter((candidate) =>
    candidate.exactPakistanDomain === top.exactPakistanDomain &&
    candidate.score === top.score && candidate.website !== top.website);
  if (similarlyRanked.length) {
    return { status: "needs-review", candidates: candidates.slice(0, 3) };
  }
  return { status: "found", website: top.website, candidates: candidates.slice(0, 3) };
}

export function extractPublicWebsiteContacts(html, sourceUrl) {
  const decoded = String(html || "")
    .replace(/&commat;|&#64;|&#x40;/gi, "@")
    .replace(/&period;|&#46;|&#x2e;/gi, ".")
    .replace(/&amp;/gi, "&")
    .replace(/&#43;|&plus;/gi, "+");
  const emailMatches = [
    ...decoded.matchAll(/mailto:([^"'?\s<>]+)/gi),
    ...decoded.matchAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi),
  ].map((match) => {
    try { return decodeURIComponent((match[1] || match[0]).split("?")[0]).trim().toLowerCase(); }
    catch { return ""; }
  }).filter((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) &&
      !/(?:example\.|test\.|noreply|no-reply|donotreply)/i.test(email));
  const emails = [...new Set(emailMatches)].map((email) => ({ value: email, sourceUrl }));
  const telLinks = [...decoded.matchAll(/tel:([^"'?\s<>]+)/gi)].map((match) => match[1]);
  const whatsappLinks = [...decoded.matchAll(/href=["']https:\/\/(?:wa\.me\/|api\.whatsapp\.com\/send\?phone=)(92\d{10})(?=[?"'&/])/gi)]
    .map(([, number]) => number);
  const visible = decoded.replace(/<[^>]+>/g, " ");
  const visiblePhones = [...visible.matchAll(/(?<![\d+])((?:\+92|0092|0)[ ().-]*3[0-6](?:[ ().-]*\d){8})(?![ ().-]*\d)/g)].map(([, number]) => number);
  const cityLandlines = [...visible.matchAll(/(?<![\d+])((?:\+92|0092|0)[ ().-]*(?:21|42)(?:[ ().-]*\d){8})(?![ ().-]*\d)/g)].map(([, number]) => number);
  const phones = [...new Set([...whatsappLinks, ...telLinks, ...visiblePhones, ...cityLandlines].flatMap((value) => {
    let decodedPhone = value;
    try { decodedPhone = decodeURIComponent(value); } catch { /* Keep the original text. */ }
    const trimmed = decodedPhone.replace(/[^\d+]/g, "");
    const digits = trimmed.replace(/\D/g, "");
    if (!/^(?:0092|92|0)(?:3[0-6]\d{8}|[1-9]\d{8,9})$/.test(digits) ||
      (trimmed.startsWith("+") && !trimmed.startsWith("+92"))) return [];
    return [{ value: decodedPhone.trim(), sourceUrl }];
  }).map(({ value }) => value))].map((value) => ({ value, sourceUrl }));
  return { emails, phones };
}

function isPublicAddress(address) {
  if (isIP(address) === 4) {
    const [a, b, c] = address.split(".").map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113));
  }
  if (isIP(address) === 6) {
    const normalized = address.toLowerCase();
    if (normalized.startsWith("::ffff:")) {
      const mappedIpv4 = normalized.slice(7);
      return isIP(mappedIpv4) === 4 && isPublicAddress(mappedIpv4);
    }
    const firstHextet = Number.parseInt(normalized.split(":")[0] || "0", 16);
    return firstHextet >= 0x2000 && firstHextet <= 0x3fff;
  }
  return false;
}

async function requestPinnedPage(url, rootDomain, resolve = dnsLookup, listing = false) {
  let current = new URL(url);
  for (let redirectCount = 0; redirectCount <= 3; redirectCount += 1) {
    const domain = listing ? current.hostname.replace(/^www\./, "") : businessDomain(current.href);
    if (!canonicalPublicUrl(current.href) || current.port || current.protocol !== "https:" || !domain ||
      (domain !== rootDomain && !domain.endsWith(`.${rootDomain}`))) {
      throw new ApiError(400, "The company website must stay on its public HTTPS domain.");
    }
    const addresses = await resolve(current.hostname, { all: true, verbatim: true });
    if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
      throw new ApiError(400, "The company website resolved to a non-public network address.");
    }
    const response = await new Promise((resolveResponse, reject) => {
      const request = https.request(current, {
        method: "GET",
        headers: { Accept: "text/html", "User-Agent": "GTM-Public-Contact-Discovery/1.0" },
        lookup: (_hostname, options, callback) => options.all
          ? callback(null, addresses.slice(0, 1))
          : callback(null, addresses[0].address, addresses[0].family),
        agent: false,
      }, (res) => {
        const chunks = [];
        let bytes = 0;
        res.on("data", (chunk) => {
          if (bytes >= maxPageBytes) return;
          const remaining = maxPageBytes - bytes;
          const part = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
          chunks.push(part);
          bytes += part.length;
        });
        res.on("end", () => resolveResponse({
          status: res.statusCode || 0,
          contentType: String(res.headers["content-type"] || ""),
          location: res.headers.location,
          body: Buffer.concat(chunks).toString("utf8"),
        }));
        res.on("error", reject);
      });
      request.setTimeout(8000, () => request.destroy(new Error("Website request timed out.")));
      request.on("error", reject);
      request.end();
    });
    if ([301, 302, 303, 307, 308].includes(response.status) && response.location) {
      if (redirectCount === 3) throw new ApiError(502, "The company website redirected too many times.");
      current = new URL(response.location, current);
      continue;
    }
    if (response.status < 200 || response.status >= 300) {
      throw new ApiError(502, `The company website returned HTTP ${response.status}.`);
    }
    if (!/text\/html|application\/xhtml\+xml/i.test(response.contentType)) {
      return { ...response, body: "" };
    }
    return { ...response, url: current.href };
  }
  throw new ApiError(502, "Could not read the company website.");
}

function publicListingUrl(value, base) {
  try {
    const url = canonicalPublicUrl(new URL(value, base).href);
    return url?.startsWith("https://") ? url : "";
  } catch {
    return "";
  }
}

function listingEvidence(html, url) {
  const job = [...html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)]
    .flatMap(([, json]) => {
      try {
        const value = JSON.parse(json);
        return Array.isArray(value) ? value : value?.["@graph"] || [value];
      } catch { return []; }
    }).find((value) => value?.["@type"] === "JobPosting");
  const organization = job?.hiringOrganization;
  const visible = html.replace(/<(script|style|nav|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");
  const contacts = extractPublicWebsiteContacts(visible + " " + (typeof job?.description === "string" ? job.description : ""), url);
  const applications = [...visible.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
    .filter(([, , label]) => /\b(?:apply|application form)\b/i.test(label.replace(/<[^>]*>/g, " ")))
    .map(([, href]) => publicListingUrl(href.replace(/&amp;/gi, "&"), url))
    .filter((link) => link && link !== url);
  return {
    ...contacts,
    applications: [...new Set(applications)].slice(0, 1),
    company: typeof organization?.name === "string" ? organization.name.trim().slice(0, 160) : "",
    website: typeof organization?.sameAs === "string" && isEmployerWebsite(organization.sameAs)
      ? publicListingUrl(organization.sameAs, url) : "",
  };
}

export async function crawlListingContacts(sourceUrl, { requestPage = requestPinnedPage } = {}) {
  const url = publicListingUrl(sourceUrl);
  if (!url) return { status: "unavailable", emails: [], phones: [] };
  const read = async (target) => {
    const page = await requestPage(target, new URL(target).hostname.replace(/^www\./, ""), undefined, true);
    return listingEvidence(page.body, page.url || target);
  };
  const listing = await read(url);
  let application;
  const applicationUrl = listing.applications[0];
  if (applicationUrl) {
    try { application = await read(applicationUrl); } catch { /* Preserve the original listing evidence. */ }
  }
  const emails = [...listing.emails, ...(application?.emails || [])];
  const phones = [...listing.phones, ...(application?.phones || [])];
  return {
    status: emails.length || phones.length ? "found" : applicationUrl && !application ? "partial" : "no-contact",
    emails, phones, applicationUrl,
    company: listing.company || application?.company,
    website: listing.website || application?.website,
  };
}

function contactPageUrls(html, baseUrl, rootDomain) {
  const urls = [];
  for (const match of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = match[1].replace(/&amp;/gi, "&");
    const label = match[2].replace(/<[^>]+>/g, " ");
    if (!contactPagePattern.test(`${href} ${label}`)) continue;
    try {
      const url = new URL(href, baseUrl);
      const domain = businessDomain(url.href);
      if (url.protocol === "https:" && domain &&
        (domain === rootDomain || domain.endsWith(`.${rootDomain}`))) {
        url.hash = "";
        urls.push(url.href);
      }
    } catch { /* Ignore malformed links from the public page. */ }
  }
  return [...new Set(urls)].slice(0, 3);
}

export async function crawlOfficialWebsiteContacts(website, { requestPage = requestPinnedPage } = {}) {
  const canonical = canonicalPublicUrl(website);
  const rootDomain = businessDomain(canonical);
  if (!canonical || !rootDomain || !isEmployerWebsite(canonical)) {
    return { status: "needs-review", emails: [], phones: [] };
  }
  const origin = new URL(canonical).origin;
  const home = await requestPage(origin, rootDomain);
  const pages = [{ url: home.url || origin, body: home.body }];
  const links = contactPageUrls(home.body, home.url || origin, rootDomain);
  const errors = [];
  for (const url of links) {
    try {
      const page = await requestPage(url, rootDomain);
      pages.push({ url: page.url || url, body: page.body });
    } catch (error) {
      errors.push(error.message || "Could not read one company contact page.");
    }
  }
  const contacts = pages.reduce((all, page) => {
    const found = extractPublicWebsiteContacts(page.body, page.url);
    return {
      emails: [...all.emails, ...found.emails],
      phones: [...all.phones, ...found.phones],
    };
  }, { emails: [], phones: [] });
  return {
    status: contacts.emails.length || contacts.phones.length
      ? errors.length ? "partial" : "found"
      : errors.length ? "unavailable" : "no-contact",
    emails: [...new Map(contacts.emails.map((item) => [item.value, item])).values()],
    phones: [...new Map(contacts.phones.map((item) => [item.value, item])).values()],
    pages: pages.map(({ url }) => url),
    errors,
  };
}

export function selectPublicRepost(rows, companyName, listing) {
  if (!listing?.location || /^(?:not verified|not specified|remote)$/i.test(listing.location)) return null;
  const company = words(companyName).join(" ");
  const place = words(listing.location).join(" ");
  const terms = [...new Set(words(listing.name))].filter((word) =>
    word.length > 2 && !company.split(" ").includes(word) &&
    !place.split(" ").includes(word) && !/^(?:hiring|looking|jobs|job|for|needed|required|the|and)$/.test(word));
  if (!company || !place || terms.length < 2) return null;
  for (const item of rows.flatMap((row) => row?.organicResults || [row])) {
    const url = publicListingUrl(item?.url || item?.link);
    const title = ` ${words(item?.title).join(" ")} `;
    const evidence = ` ${words(`${item?.title || ""} ${item?.description || item?.snippet || ""}`).join(" ")} `;
    if (url && url !== listing.sourceUrl && !isJobBoardSearch(url) &&
      evidence.includes(` ${company} `) && evidence.includes(` ${place} `) &&
      terms.filter((term) => title.includes(` ${term} `)).length >= 2 &&
      hasPakistanEvidence(evidence, [listing.location])) return url;
  }
  return null;
}

export async function startOfficialWebsiteSearch(companyName, location, api = apify, listingTitle, afterActorId) {
  if (!env.apify.token) throw new ApiError(503, "Apify is not configured for official website search.");
  if (!companyName?.trim()) return null;
  const query = `"${companyName.trim().slice(0, 100)}" official website ${String(location || "").slice(0, 60)} Pakistan`
    .replace(/\s+/g, " ").trim().slice(0, 240);
  const queries = [query];
  if (listingTitle) {
    const title = listingTitle.replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).slice(0, 10).join(" ");
    if (title) queries.push(`"${companyName.replace(/["\r\n]/g, "").slice(0, 70)}" ${title} ${String(location || "").slice(0, 45)} Pakistan`.slice(0, 240));
  }
  const input = buildGoogleSearchInput(queries, 10);
  const actorIds = [
    env.apify.opportunities.primaryActorId,
    ...env.apify.opportunities.fallbackActorIds,
  ];
  const remaining = actorIds.slice(afterActorId ? actorIds.indexOf(afterActorId) + 1 : 0);
  if (!remaining.length || (afterActorId && !actorIds.includes(afterActorId))) return null;
  const timeout = Math.min(3600, Math.max(120, env.apify.actorTimeoutSeconds));
  const launched = await startWithFallback(remaining, input, async (actorId, actorInput) => {
    const response = await api(
      `acts/${encodeURIComponent(actorId)}/runs?timeout=${timeout}&waitForFinish=0`,
      actorInput,
    );
    if (!response?.data?.id) throw new ApiError(502, "Apify did not return a website-search run ID.");
    return response.data;
  });
  return { runId: launched.data.id, actorId: launched.actorId };
}

export async function getOfficialWebsiteSearchResult(runId, companyName, api = apify, listing) {
  const response = await api(`actor-runs/${encodeURIComponent(runId)}`);
  const run = response?.data;
  if (!run?.status) throw new ApiError(502, "Apify returned an invalid website-search status.");
  if (["READY", "RUNNING", "ABORTING", "TIMING-OUT"].includes(run.status)) {
    return { status: "pending" };
  }
  if (["FAILED", "TIMED-OUT", "ABORTED"].includes(run.status)) {
    return { status: "actor-failed", actorStatus: run.status };
  }
  if (run.status !== "SUCCEEDED" || !run.defaultDatasetId) {
    throw new ApiError(502, `Apify website search ended with status ${run.status}.`);
  }
  const dataset = await api(
    `datasets/${encodeURIComponent(run.defaultDatasetId)}/items?clean=true&limit=100`,
  );
  const rows = Array.isArray(dataset) ? dataset : dataset?.data;
  if (!Array.isArray(rows)) throw new ApiError(502, "Apify returned invalid website-search results.");
  return { ...selectOfficialWebsite(rows, companyName), repostUrl: selectPublicRepost(rows, companyName, listing) };
}

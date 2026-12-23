import { ApiError } from "../../utils/ApiError.js";
import { createHash } from "node:crypto";
import { locationParts, matchesTargetLocation, splitLocations } from "./apifySources.js";

export const apolloPreviewKey = (id) => createHash("sha256").update(id).digest("hex");
export const apolloCreditsExhausted = (error) => error.details?.code === "BILLING.LIMIT.CREDITS_EXHAUSTED";
export const apolloCreditMessage = "Apollo credits are exhausted for this billing cycle. Try again after the credits renew.";

async function requestApollo(path, query, request, method = "POST") {
  const url = new URL(path, "https://api.apollo.io/api/v1/");
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  const response = await request(url, {
    method,
    headers: { "X-Api-Key": process.env.APOLLO_API_KEY.trim(), Accept: "application/json" },
    signal: AbortSignal.timeout(8000),
  }).catch((error) => {
    throw new Error(`Apollo ${method} ${path}: ${error.name}`, { cause: error });
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw Object.assign(new Error(`Apollo ${method} ${path}: HTTP ${response.status}`), {
      status: response.status, details: body?.error_details,
    });
  }
  return response.json();
}

export async function startApolloMobile(personId, request = fetch) {
  const result = await requestApollo("people/match", {
    id: personId, reveal_phone_number: "true", reveal_personal_emails: "false", poll_only: "true",
  }, request);
  if (result.person?.id !== personId) return { status: "not-found" };
  if (result.phone_enrichment?.status !== "pending") return { status: "not-started" };
  if (!/^-?\d+$/.test(result.request_id_str ?? "") || typeof result.request_id_str !== "string") {
    throw new Error("Apollo did not return a valid phone request ID.");
  }
  return { status: "pending", requestId: result.request_id_str };
}

export async function pollApolloMobile(requestId, personId, request = fetch) {
  let result;
  try {
    result = await requestApollo(`webhook_result/${encodeURIComponent(requestId)}`, {}, request, "GET");
  } catch (error) {
    if (error.details?.code === "WEBHOOK_RESULT.NOT_FOUND.RESULT_PENDING") {
      return { status: "pending", delay: Number(error.details.suggestion?.retry_after_seconds) || 15 };
    }
    throw error;
  }
  const person = result.webhook_result?.people?.find(({ id }) => id === personId);
  const phones = (person?.phone_numbers ?? [])
    .filter(({ type_cd, status_cd }) => ["mobile", "work_direct"].includes(type_cd) && status_cd === "valid_number")
    .map(({ sanitized_number, raw_number, type_cd, dnc_status_cd }) => ({
      number: sanitized_number || raw_number,
      status: dnc_status_cd === "found" ? "Do not call" : type_cd === "mobile" ? "Mobile" : "Work direct",
    }))
    .filter(({ number }) => typeof number === "string" && /^\+?[\d ()-]{7,25}$/.test(number));
  return { status: phones.length ? "found" : "not-found", phones };
}

export function businessDomain(website) {
  try {
    const url = new URL(website);
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    if (!["https:", "http:"].includes(url.protocol) || !host.includes(".") ||
      /(^|\.)(linkedin\.com|instagram\.com|facebook\.com|google\.com|linktr\.ee|youtube\.com|tiktok\.com|yelp\.com|tripadvisor\.com|enic\.pk|infoisinfo\.com\.pk)$/.test(host)) return "";
    return host;
  } catch {
    return "";
  }
}

function linkedinCompany(value) {
  try {
    const url = new URL(value);
    const slug = url.pathname.match(/^\/company\/([^/]+)/i)?.[1];
    if (url.protocol === "https:" && /^(?:[a-z]{2,3}\.)?linkedin\.com$/i.test(url.hostname) && slug) {
      return `https://www.linkedin.com/company/${slug.toLowerCase()}`;
    }
  } catch {
    return undefined;
  }
}

const companyName = (value) => String(value ?? "").normalize("NFKC").toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const officePhone = (organization) =>
  organization?.primary_phone?.number?.trim() || organization?.phone?.trim();

function hasRequestedFields(contact, options) {
  return (!options.role || Boolean(contact?.title && contact?.company)) &&
    (!options.email || Boolean(contact?.email)) &&
    (!options.phone || Boolean(contact?.phone));
}

async function lookupOfficePhone(domain, request) {
  try {
    const { organization } = await requestApollo("organizations/enrich", { domain }, request, "GET");
    const returnedDomain = organization?.primary_domain || businessDomain(organization?.website_url);
    if (returnedDomain?.trim().toLowerCase().replace(/^www\./, "") === domain) {
      return officePhone(organization);
    }
    console.info("[Data collection] Apollo office phone lookup had no confirmed domain match");
  } catch (error) {
    if (apolloCreditsExhausted(error)) throw error;
    console.warn("[Data collection] Apollo office phone lookup failed", error.message);
  }
}

async function resolveCompany(lead, targetLocations, request) {
  const linkedin = linkedinCompany(lead.profileUrl) ?? linkedinCompany(lead.website);
  if (linkedin) {
    const { organization } = await requestApollo("organizations/enrich", { linkedin_url: linkedin }, request, "GET");
    if (organization?.id && linkedinCompany(organization.linkedin_url) === linkedin) return organization;
  }

  const cities = [...new Set(splitLocations(targetLocations).map((target) =>
    locationParts(target).at(-1)?.toLowerCase()).filter(Boolean))];
  const matchingCities = cities.filter((city) => matchesTargetLocation(lead.location ?? "", city));
  const city = matchingCities.length === 1 ? matchingCities[0] : cities.length === 1 ? cities[0] : undefined;
  const name = companyName(lead.name);
  if (!city || !name) return;

  const { organizations = [] } = await requestApollo("mixed_companies/search", {
    q_organization_name: lead.name,
    "organization_locations[]": `${city}, Pakistan`,
    per_page: "25",
  }, request);
  const matches = organizations.filter((organization) => organization.id &&
    companyName(organization.name) === name && companyName(organization.city) === companyName(city) &&
    ["pakistan", "pk"].includes(companyName(organization.country)));
  if (matches.length === 1) return matches[0];
}

export async function lookupApolloContacts(leads, options, request = fetch, targetLocations = "") {
  if (!process.env.APOLLO_API_KEY?.trim()) throw new ApiError(503, "Apollo is not configured on the server.");
  return Promise.all(leads.map(async (lead) => {
    const previous = lead.apollo;
    const legacyPublicPhone = lead.sourcePhone && previous?.phone === lead.sourcePhone && !previous.phoneSource;
    if (options.skip && lead.apollo?.status === "enriched" &&
      hasRequestedFields(previous, options) && !(options.phone && legacyPublicPhone) &&
      (!options.mobile || previous.personId)) return previous;
    const domain = businessDomain(lead.website);
    let apollo = { status: "no-match" };
    try {
      if (options.phone && !options.role && !options.email && !options.profile && !options.mobile) {
        const phone = domain ? await lookupOfficePhone(domain, request)
          : officePhone(await resolveCompany(lead, targetLocations, request));
        return phone ? { status: "enriched", phone, phoneSource: "Apollo" }
          : { status: domain ? "no-match" : "needs-review" };
      }
      const personName = lead.personName?.trim();
      const nameKey = (value) => String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
      const byName = options.profile && domain && personName?.split(/\s+/).length >= 2;
      if (options.profile && (lead.sourceEmail || lead.personProfileUrl || byName)) {
        const { person } = await requestApollo("people/match", {
          ...(lead.sourceEmail && { email: lead.sourceEmail }),
          ...(lead.personProfileUrl && { linkedin_url: lead.personProfileUrl }),
          ...(byName && !lead.sourceEmail && !lead.personProfileUrl && { name: personName, domain }),
          reveal_personal_emails: "false",
          reveal_phone_number: "false",
        }, request);
        const profileKey = (url) => url?.match(/^https:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/([^/?#]+)/i)?.[1]?.toLowerCase();
        const exactEmail = lead.sourceEmail && person?.email?.toLowerCase() === lead.sourceEmail.toLowerCase();
        const profile = profileKey(lead.personProfileUrl);
        const matchedEmployer = businessDomain(person?.organization?.website_url) ||
          person?.organization?.primary_domain?.toLowerCase();
        const exactPerson = byName && matchedEmployer === domain && nameKey(person?.name) === nameKey(personName);
        if (person?.id && (exactEmail || (profile && profileKey(person.linkedin_url) === profile) || exactPerson)) {
          const contact = {
            status: "partial",
            personId: person.id,
            name: person.name,
            title: options.role ? person.title : undefined,
            company: options.role ? person.organization?.name : undefined,
            email: options.email && person.email_status === "verified" ? person.email : undefined,
            phone: options.phone ? officePhone(person.organization) ||
              (matchedEmployer && await lookupOfficePhone(matchedEmployer, request)) : undefined,
            ...(options.profile && {
              profileUrl: person.linkedin_url,
              location: [person.city, person.state, person.country].filter(Boolean).join(", "),
            }),
          };
          if (contact.phone) contact.phoneSource = "Apollo";
          if (hasRequestedFields(contact, options)) contact.status = "enriched";
          return contact;
        }
        if (byName || (!lead.name && !domain)) return apollo;
      }
      const organization = domain ? undefined : await resolveCompany(lead, targetLocations, request);
      if (!domain && !organization) {
        apollo = { status: "needs-review" };
      } else {
        const employerFilter = organization ? { "organization_ids[]": organization.id }
          : { "q_organization_domains_list[]": domain };
        const result = await requestApollo("mixed_people/api_search", {
          ...employerFilter,
          per_page: options.email ? "5" : "1",
        }, request);
        const candidates = result.people ?? [];
        const candidate = (options.email && candidates.find(({ id, has_email }) => id && has_email === true)) ||
          candidates.find(({ id }) => id);
        if (candidate) {
          const { person } = await requestApollo("people/match", {
            id: candidate.id, reveal_personal_emails: "false", reveal_phone_number: "false",
          }, request);
          if (person?.id === candidate.id && (!organization ||
            (person.organization_id ?? person.organization?.id) === organization.id)) {
            let phone = options.phone
              ? officePhone(person.organization) || officePhone(organization)
              : undefined;
            const employerDomain = domain || businessDomain(organization?.website_url) ||
              businessDomain(person.organization?.website_url);
            if (options.phone && !phone && employerDomain) phone = await lookupOfficePhone(employerDomain, request);
            apollo = {
              status: "partial", name: person.name, personId: person.id,
              title: options.role ? person.title : undefined,
              company: options.role ? person.organization?.name || organization?.name : undefined,
              email: options.email && person.email_status === "verified" ? person.email : undefined,
              phone,
              ...(options.profile && {
                profileUrl: person.linkedin_url || candidate.linkedin_url,
                location: [person.city, person.state, person.country].filter(Boolean).join(", "),
              }),
            };
            if (hasRequestedFields(apollo, options)) apollo.status = "enriched";
            console.info("[Data collection] Apollo contact fields", {
              workEmailRequested: Boolean(options.email),
              workEmailReturned: Boolean(options.email && apollo.email),
              verifiedWorkEmailFound: Boolean(apollo.email),
              officePhoneRequested: Boolean(options.phone),
              officePhoneFound: Boolean(apollo.phone),
            });
          }
        }
        if (apollo.status === "no-match" && (options.profile || options.phone)) {
          const phone = options.phone
            ? officePhone(organization) || (domain ? await lookupOfficePhone(domain, request) : undefined)
            : undefined;
          if ((options.profile && organization?.name) || phone) {
            apollo = {
              status: "partial",
              company: organization?.name || lead.name || undefined,
              phone,
              location: [organization?.city, organization?.state, organization?.country].filter(Boolean).join(", "),
            };
          }
        }
      }
    } catch (error) {
      console.warn("[Data collection] Apollo lookup failed", error.message);
      apollo = { status: "unavailable", ...(apolloCreditsExhausted(error) && { errorCode: error.details.code }), message: apolloCreditsExhausted(error) ? apolloCreditMessage
        : error.status === 422 ? "Apollo rejected the contact lookup (HTTP 422). Check the person's LinkedIn profile or confirmed work email."
        : error.status === 429 ? "Apollo rate limit reached. Try again later."
        : "Apollo could not complete the contact lookup." };
    }
    if (apollo.phone) apollo.phoneSource = "Apollo";
    if (previous?.status === "enriched" && apollo.status !== "enriched") {
      const merged = { ...previous, ...(apollo.personId && { personId: apollo.personId }),
        ...(apollo.phone && { phone: apollo.phone, phoneSource: "Apollo" }), ...(apollo.message && { message: apollo.message }), ...(apollo.errorCode && { errorCode: apollo.errorCode }) };
      if (options.phone && legacyPublicPhone && !apollo.phone) return { ...merged, status: "partial" };
      return hasRequestedFields(merged, options) ? merged : { ...merged, status: "partial" };
    }
    return apollo;
  }));
}

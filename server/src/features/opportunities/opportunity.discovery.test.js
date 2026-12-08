import test from "node:test";
import assert from "node:assert/strict";
import {
  buildGoogleSearchInput,
  buildOpportunityLinkedInInput,
  buildOpportunityInstagramInput,
  buildOpportunityQueries,
  canonicalPublicUrl,
  normalizeOpportunityResults,
  normalizeLinkedInOpportunities,
  normalizeInstagramOpportunities,
  limitOpportunitySources,
  isJobBoardSearch,
  opportunitySearchLimits,
  readOpportunitySource,
} from "./opportunity.discovery.js";
import { buildFallbackInput, apifySources } from "../dataEnrichment/apifySources.js";

test("builds Instagram profile searches and keeps relevant public Pakistani accounts", () => {
  const service = { name: "Video editing for restaurants", locations: ["Islamabad", "Rawalpindi"] };
  assert.deepEqual(buildOpportunityInstagramInput(service, 9), {
    resultsType: "details", search: "restaurants Pakistan", searchType: "user", searchLimit: 9,
  });
  const { results, stats } = normalizeInstagramOpportunities([
    { username: "sample.restaurant", fullName: "Sample Restaurant", bio: "Restaurant in Islamabad, Pakistan" },
    { username: "sample.restaurant", fullName: "Sample Restaurant", biography: "Restaurant in Islamabad" },
    { username: "private.restaurant", fullName: "Private Restaurant", biography: "Restaurant in Islamabad", is_private: true },
    { username: "foreign", fullName: "Other restaurant", biography: "Restaurant in Mumbai, India" },
    { username: "irrelevant", fullName: "Plumber", biography: "Plumbing services in Islamabad" },
  ], service, 10);
  assert.deepEqual(results.map(({ source, sourceUrl, category }) => [source, sourceUrl, category]), [
    ["Instagram", "https://instagram.com/sample.restaurant/", "Instagram prospect"],
  ]);
  assert.equal(stats.duplicates, 1);
  assert.equal(stats.invalidSkipped, 3);
});

test("adapts the Deepmine fallback input and retains only relevant Instagram requests", () => {
  const service = { name: "Video editing for restaurants", keywords: ["video editing"], locations: ["Islamabad"] };
  assert.deepEqual(buildOpportunityInstagramInput(service, 8, true), {
    resultsType: "reels", search: "video editing Islamabad Pakistan", resultsLimit: 8, maxResults: 8,
  });
  const { results, stats } = normalizeInstagramOpportunities([
    { url: "https://www.instagram.com/reel/abc/", caption: "Hiring a video editor", locationName: "Islamabad, Pakistan" },
    { url: "https://www.instagram.com/reel/def/", caption: "Great video editing service in Islamabad" },
    { url: "https://www.instagram.com/reel/ghi/", caption: "Hiring a video editor in Karachi, Pakistan" },
  ], service, 8, true);
  assert.deepEqual(results.map(({ source, category }) => [source, category]), [["Instagram", "Service request"]]);
  assert.equal(stats.invalidSkipped, 2);
});

test("keeps results from all three sources when they exceed the scan limit", () => {
  const results = ["Google Search", "LinkedIn", "Instagram"].flatMap((source) =>
    [1, 2, 3].map((index) => ({ source, id: source + index })));
  assert.deepEqual(limitOpportunitySources(results, 3).map(({ source }) => source), ["Google Search", "LinkedIn", "Instagram"]);
});

test("uses both LinkedIn actor input formats and labels companies as prospects", () => {
  const service = { name: "Video editing for restaurants", locations: ["Islamabad"] };
  const input = buildOpportunityLinkedInInput(service, 10);
  assert.deepEqual(input, { scraperMode: "full", searchQuery: "restaurants", locations: ["Islamabad, Pakistan"], maxItems: 10 });
  assert.deepEqual(buildFallbackInput(apifySources.linkedin.fallbackActorIds[0], input), {
    searchKeywords: ["restaurants"], searchLocation: "Islamabad, Pakistan", maxResultsPerSearch: 10,
  });
  const { results, stats } = normalizeLinkedInOpportunities([
    { name: "Example Restaurant", linkedinUrl: "https://www.linkedin.com/company/example/", location: "Islamabad, Pakistan", website: "https://restaurant.pk/", phone: { number: "+92 51 1234567", extension: "9" } },
    { name: "Another Restaurant", linkedinUrl: "https://www.linkedin.com/company/elsewhere/", location: "Mumbai, India" },
    { name: "A person", linkedinUrl: "https://www.linkedin.com/in/example/", location: "Islamabad, Pakistan" },
  ], service, 10);
  assert.equal(results.length, 1);
  assert.equal(results[0].category, "Company prospect");
  assert.equal(results[0].source, "LinkedIn");
  assert.equal(results[0].companyWebsite, "https://restaurant.pk/");
  assert.equal(results[0].sourceDetails.phone, "+92 51 1234567");
  assert.equal(results[0].sourceDetails.personName, "");
  assert.deepEqual(stats, { duplicates: 0, incomplete: 0, invalidSkipped: 2 });
});

test("filters job-board search pages while retaining direct listings", () => {
  const urls = [
    "https://pk.indeed.com/q-software-developer-l-karachi-jobs.html",
    "https://pk.jooble.org/jobs-software-developer/Karachi",
    "https://www.glassdoor.com/Job/karachi-software-developer-jobs-SRCH_KO0,18.htm",
    "https://www.glassdoor.com/Explore/top-senior-software-developer-companies-karachi_IO.4,29_IL.40,47_IM1122.htm",
    "https://pk.indeed.com/viewjob?jk=123",
    "https://pk.indeed.com/jobs?vjk=123",
    "https://pk.jooble.org/desc/123",
    "https://www.glassdoor.com/job-listing/developer-JV123.htm",
    "https://employer.com/careers/jobs",
  ];
  assert.deepEqual(urls.map(isJobBoardSearch), [true, true, true, true, false, false, false, false, false]);
  const { results, stats } = normalizeOpportunityResults(urls.map((url) => ({
    url, title: "Hiring a video editor in Karachi",
  })), { name: "Video editor", locations: ["Karachi"] });
  assert.equal(results.length, 5);
  assert.equal(stats.invalidSkipped, 4);
});

test("removes a role prefix from an extracted hospital name", () => {
  const title = "MANAGER SOFTWARE APPLICATION Patel Hospital is hiring";
  assert.equal(readOpportunitySource({ name: title }).organizationName, "Patel Hospital");
  assert.equal(readOpportunitySource({
    name: title, organizationName: "MANAGER SOFTWARE APPLICATION Patel Hospital",
  }).organizationName, "Patel Hospital");
});

test("uses an explicitly named employer before 'is hiring'", () => {
  assert.equal(readOpportunitySource({
    name: "The Education Hub is hiring senior and junior graphic designers",
  }).organizationName, "The Education Hub");
  assert.equal(readOpportunitySource({ name: "We are hiring a video editor" }).organizationName, "");
});

test("finds contact evidence in stored listing titles and snippets", () => {
  assert.deepEqual(readOpportunitySource({
    name: "Software developer needed at Example Hospital",
    quote: "Apply at hiring@example.org or WhatsApp 03001234567. https://www.linkedin.com/in/example-person",
  }), {
    email: "hiring@example.org",
    phone: "03001234567",
    profileUrl: "https://www.linkedin.com/in/example-person",
    personName: "",
    organizationName: "Example Hospital",
    emailSource: "Original listing",
    emailUrl: "",
    phoneSource: "Original listing",
    phoneUrl: "",
  });
  assert.equal(readOpportunitySource({ quote: "Salary 150000 and posting ID 123456789." }).phone, "");
  assert.deepEqual(readOpportunitySource({ organizationName: "Example Hospital" }, {
    contactEmail: "work@example.org",
    phoneNumber: "+92 21 12345678",
    linkedinUrl: "https://www.linkedin.com/in/example-person",
    authorName: "Jane Doe",
  }), {
    email: "work@example.org",
    phone: "+92 21 12345678",
    profileUrl: "https://www.linkedin.com/in/example-person",
    personName: "Jane Doe",
    organizationName: "Example Hospital",
    emailSource: "Original listing",
    emailUrl: "",
    phoneSource: "Original listing",
    phoneUrl: "",
  });
});

const service = {
  name: "Video editing",
  category: "video_editing",
  keywords: ["reels", "short films"],
  locations: ["Karachi"],
};

test("builds bounded Google queries from service terms and location", () => {
  const queries = buildOpportunityQueries(service);
  assert.ok(queries.length > 0);
  assert.ok(queries.length <= opportunitySearchLimits.maxQueries);
  assert.ok(queries.some((query) => query.includes("Karachi")));
  assert.ok(queries.some((query) => query.includes("site:facebook.com")));

  const input = buildGoogleSearchInput(queries);
  assert.equal(input.maxPagesPerQuery, 1);
  assert.equal(input.countryCode, "pk");
  assert.equal(input.languageCode, "en");
  assert.equal(input.queries.split("\n").length, queries.length);
  assert.throws(() => buildGoogleSearchInput(Array(6).fill("search")), /1 and 5/);
  assert.ok(buildOpportunityQueries({ name: 'Video"\nhiring', locations: ["Karachi"] })
    .every((query) => !query.includes("\n")));
});

test("accepts only safe public URLs and removes tracking parameters", () => {
  assert.equal(
    canonicalPublicUrl("https://www.example.com/post?utm_source=search&id=2#top"),
    "https://example.com/post?id=2",
  );
  assert.equal(canonicalPublicUrl("https://www.linkedin.com/jobs/view/1"), "");
  assert.equal(canonicalPublicUrl("http://127.0.0.1/post"), "");
  assert.equal(canonicalPublicUrl("javascript:alert(1)"), "");
});

test("normalizes relevant public opportunities and reports duplicates/incomplete/invalid rows", () => {
  const { results, stats } = normalizeOpportunityResults([
    {
      organicResults: [
        {
          title: "Looking for a video editor for reels",
          url: "https://example.com/job?utm_source=google",
          description: "We need a video editor for a short film project in Karachi.",
          dateText: "2 days ago",
          companyName: "Example Studio",
        },
        {
          title: "Looking for a video editor for reels",
          url: "https://www.example.com/job",
          description: "We need a video editor for a short film project in Karachi.",
        },
        {
          title: "Hiring a reels editor",
          url: "https://example.org/request",
        },
        {
          title: "Looking for a video editor",
          url: "https://www.linkedin.com/jobs/view/12",
          description: "We need a video editor.",
        },
        {
          title: "A video editing tutorial",
          url: "https://example.net/tutorial",
          description: "A guide to video editing.",
        },
        { title: "Malformed result", url: "javascript:alert(1)" },
      ],
    },
  ], service);

  assert.equal(results.length, 1);
  assert.equal(results[0].sourceUrl, "https://example.com/job");
  assert.equal(results[0].organizationName, "Example Studio");
  assert.equal(results[0].saved, false);
  assert.ok(results[0].match >= 60 && results[0].match <= 100);
  assert.equal(stats.duplicates, 1);
  assert.equal(stats.incomplete, 0);
  assert.equal(stats.invalidSkipped, 4);
});

test("caps stored opportunities without undercounting remaining skipped results", () => {
  const rows = Array.from({ length: 60 }, (_, index) => ({
    title: `Need a video editor ${index}`,
    url: `https://example.com/requests/${index}`,
    description: "Hiring for short film editing in Karachi.",
    dateText: "Today",
  }));
  const { results, stats } = normalizeOpportunityResults(rows, service);
  assert.equal(results.length, 50);
  assert.equal(normalizeOpportunityResults(rows, service, 8).results.length, 8);
  assert.equal(normalizeOpportunityResults(rows, service, opportunitySearchLimits.maxResults).results.length, 60);
  assert.equal(buildGoogleSearchInput(["search"], 25).maxPagesPerQuery, 3);
  assert.equal(stats.incomplete, 0);
  assert.equal(stats.invalidSkipped, 0);
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  crawlOfficialWebsiteContacts,
  crawlListingContacts,
  extractPublicWebsiteContacts,
  selectOfficialWebsite,
  selectPublicRepost,
} from "./officialContact.js";

test("uses a repost only when company, role and location agree", () => {
  const listing = {
    name: "Manager Software Application Patel Hospital",
    location: "Karachi",
    sourceUrl: "https://facebook.com/jobs/example",
  };
  const matching = {
    title: "Manager Software Application at Patel Hospital",
    description: "Vacancy in Karachi",
    url: "https://patelhospital.example/careers/manager",
  };
  assert.equal(selectPublicRepost([
    { ...matching, description: "Vacancy in London" },
    { ...matching, title: "Nurse at Patel Hospital" },
    matching,
  ], "Patel Hospital", listing), matching.url);
});

test("selects company-matched official websites and ignores social and directory results", () => {
  const result = selectOfficialWebsite([
    {
      organicResults: [
        { title: "Patel Hospital", url: "https://www.facebook.com/patelhospital" },
        { title: "Patel Hospital listings", url: "https://yellowpages.com/patel-hospital" },
        { title: "Patel Hospital - Official Website Karachi", url: "https://www.patelhospital.example/about" },
        { title: "Patel Hospital Karachi jobs", url: "https://pk.expertini.com/jobs/patel" },
        { title: "Patel Hospital London", url: "https://patelhospital.example.net/" },
      ],
    },
  ], "Manager Software Application Patel Hospital");
  assert.equal(result.status, "found");
  assert.equal(result.website, "https://patelhospital.example");
});

test("asks for review rather than choosing between equally matched company domains", () => {
  const result = selectOfficialWebsite([
    { title: "Acme Health Official Pakistan", url: "https://acmehealth.example" },
    { title: "Acme Health Karachi", url: "https://acme-health.example" },
  ], "Acme Health");
  assert.equal(result.status, "needs-review");
  assert.equal(result.candidates.length, 2);
});

test("prioritizes an exact Pakistani employer domain over repost sites", () => {
  const result = selectOfficialWebsite([
    { title: "Software role at Patel Hospital Karachi", url: "https://jobs.example.org/patel" },
    { title: "Vacancies", url: "https://patel-hospital.org.pk/careers" },
  ], "Patel Hospital");
  assert.equal(result.website, "https://patel-hospital.org.pk");
});

test("extracts published email addresses and Pakistani phone numbers with source URLs", () => {
  const result = extractPublicWebsiteContacts(
    '<a href="mailto:info@acme.org">Email us</a><a href="tel:+92%20300%201234567">Call</a>',
    "https://example.org/contact",
  );
  assert.deepEqual(result.emails, [{
    value: "info@acme.org",
    sourceUrl: "https://example.org/contact",
  }]);
  assert.deepEqual(result.phones, [{
    value: "+92 300 1234567",
    sourceUrl: "https://example.org/contact",
  }]);
});

test("reads job identity and contacts from a linked public application page", async () => {
  const url = "https://jobs.example.org/vacancy";
  const apply = "https://careers.acme.org/application";
  const result = await crawlListingContacts(url, {
    requestPage: async (page) => ({
      url: page,
      body: page === url
        ? `<script type="application/ld+json">{"@type":"JobPosting","hiringOrganization":{"name":"Acme","sameAs":"https://acme.org"}}</script><a href="${apply}">Apply now</a>`
        : '<a href="mailto:jobs@acme.org">Email</a><a href="tel:+92%20300%201234567">Mobile</a>',
    }),
  });
  assert.equal(result.company, "Acme");
  assert.equal(result.website, "https://acme.org/");
  assert.deepEqual(result.emails[0], { value: "jobs@acme.org", sourceUrl: apply });
  assert.deepEqual(result.phones[0], { value: "+92 300 1234567", sourceUrl: apply });
});

test("checks the home page and same-company contact pages only", async () => {
  const visited = [];
  const result = await crawlOfficialWebsiteContacts("https://example.org", {
    requestPage: async (url, domain) => {
      assert.equal(domain, "example.org");
      visited.push(url);
      if (new URL(url).pathname === "/") {
        return {
          url,
          body: '<a href="/contact-us">Contact</a><a href="https://other.example/contact">External</a>',
        };
      }
      return {
        url,
        body: '<a href="mailto:hello@acme.org">Email</a><a href="tel:02112345678">Call</a><a href="https://wa.me/923001234567">WhatsApp</a><p>Company number 0546437075578</p>',
      };
    },
  });
  assert.deepEqual(visited, ["https://example.org", "https://example.org/contact-us"]);
  assert.equal(result.status, "found");
  assert.equal(result.emails[0].value, "hello@acme.org");
  assert.deepEqual(result.phones.map(({ value }) => value), ["923001234567", "02112345678"]);
});

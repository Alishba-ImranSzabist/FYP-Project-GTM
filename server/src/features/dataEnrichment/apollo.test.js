import assert from "node:assert/strict";
import { test } from "node:test";
import { lookupApolloContacts, pollApolloMobile, startApolloMobile } from "./apollo.js";

const response = (body) => ({ ok: true, json: async () => body });

async function setApiKeyForTest(t) {
  const previous = process.env.APOLLO_API_KEY;
  process.env.APOLLO_API_KEY = "test-api-key";
  t.after(() => {
    if (previous === undefined) delete process.env.APOLLO_API_KEY;
    else process.env.APOLLO_API_KEY = previous;
  });
}

test("opts in to Apollo phone lookup and polls by the exact top-level request ID", async (t) => {
  await setApiKeyForTest(t);
  const requestId = "1039995589705121900";
  const started = await startApolloMobile("person-1", async (url) => {
    assert.equal(url.searchParams.get("poll_only"), "true");
    assert.equal(url.searchParams.get("reveal_phone_number"), "true");
    assert.equal(url.searchParams.get("reveal_personal_emails"), "false");
    return response({
      person: { id: "person-1" }, request_id_str: requestId,
      phone_enrichment: { status: "pending", request_id: "internal-id" },
    });
  });
  assert.deepEqual(started, { status: "pending", requestId });
  const result = await pollApolloMobile(started.requestId, "person-1", async (url, { method }) => {
    assert.equal(method, "GET");
    assert.ok(url.pathname.endsWith(`/webhook_result/${requestId}`));
    return response({ webhook_status: "skipped", webhook_result: { people: [
      { id: "person-1", phone_numbers: [
        { type_cd: "mobile", status_cd: "valid_number", sanitized_number: "+923001234567" },
        { type_cd: "home", status_cd: "valid_number", sanitized_number: "+923001234568" },
        { type_cd: "work_direct", status_cd: "invalid_number", sanitized_number: "+923001234569" },
      ] },
    ] } });
  });
  assert.deepEqual(result, { status: "found", phones: [{ number: "+923001234567", status: "Mobile" }] });
});

test("checks Apollo for an office number even when a public number was saved as enriched", async (t) => {
  await setApiKeyForTest(t);
  const sourcePhone = "051 111 1111";
  const [contact] = await lookupApolloContacts([{
    name: "Example Clinic", website: "https://example.com", sourcePhone,
    apollo: { status: "enriched", phone: sourcePhone },
  }], { phone: true, skip: true }, async (url) => {
    if (url.pathname.endsWith("/mixed_people/api_search")) return response({ people: [] });
    assert.ok(url.pathname.endsWith("/organizations/enrich"));
    assert.equal(url.searchParams.get("domain"), "example.com");
    return response({ organization: { primary_domain: "example.com", phone: "+92 51 222 2222" } });
  });
  assert.equal(contact.phone, "+92 51 222 2222");
  assert.equal(contact.phoneSource, "Apollo");
});

test("matches an opportunity contact by full name and employer domain", async (t) => {
  await setApiKeyForTest(t);
  const [contact] = await lookupApolloContacts(
    [{ personName: "Jane Doe", website: "https://acme.org" }],
    { profile: true, email: true, phone: true },
    async (url) => {
      assert.equal(url.pathname, "/api/v1/people/match");
      assert.equal(url.searchParams.get("name"), "Jane Doe");
      assert.equal(url.searchParams.get("domain"), "acme.org");
      return response({ person: {
        id: "1", name: "Jane Doe", email: "jane@acme.org", email_status: "verified",
        organization: { primary_domain: "acme.org", phone: "021-38658894" },
      } });
    },
  );
  assert.equal(contact.email, "jane@acme.org");
  assert.equal(contact.phone, "021-38658894");
});

test("uses an exact listing identity for opportunity enrichment without an employer", async (t) => {
  await setApiKeyForTest(t);
  const email = "work@example.org";
  const [contact] = await lookupApolloContacts(
    [{ sourceEmail: email }],
    { email: true, profile: true },
    async (url) => {
      assert.equal(url.pathname, "/api/v1/people/match");
      assert.equal(url.searchParams.get("email"), email);
      assert.equal(url.searchParams.get("reveal_phone_number"), "false");
      return response({ person: { id: "1", email, email_status: "verified" } });
    },
  );
  assert.equal(contact.email, email);
});

test("enriches one email-capable Apollo candidate per business", async (t) => {
  await setApiKeyForTest(t);
  const matchedIds = [];
  const request = async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/mixed_people/api_search")) {
      return response({ people: [{ id: "first", has_email: false }, { id: "second", has_email: true }] });
    }
    if (parsed.pathname.endsWith("/people/match")) {
      const id = parsed.searchParams.get("id");
      matchedIds.push(id);
      return response({ person: {
        id, name: "Second Candidate", email: "verified@example.com", email_status: "verified",
        title: "Director", organization: { id: "org-1", name: "Example Ltd", primary_phone: { number: "+1 555 0100" } },
      } });
    }
    throw new Error(`Unexpected Apollo endpoint: ${parsed.pathname}`);
  };

  const [contact] = await lookupApolloContacts(
    [{ id: "lead-1", website: "https://example.com", name: "Example Ltd" }],
    { email: true, phone: true, role: true, skip: false },
    request,
  );

  assert.deepEqual(matchedIds, ["second"]);
  assert.equal(contact.name, "Second Candidate");
  assert.equal(contact.email, "verified@example.com");
  assert.equal(contact.phone, "+1 555 0100");
});

test("reports exhausted Apollo credits separately from an invalid contact", async (t) => {
  await setApiKeyForTest(t);
  const request = async (url) => {
    if (new URL(url).pathname.endsWith("/mixed_people/api_search")) return response({ people: [{ id: "candidate", has_email: true }] });
    return { ok: false, status: 422, json: async () => ({ error_details: { code: "BILLING.LIMIT.CREDITS_EXHAUSTED" } }) };
  };
  const [contact] = await lookupApolloContacts(
    [{ id: "lead-1", name: "Example Ltd", website: "https://example.com" }],
    { role: true, email: true, phone: false, skip: true }, request,
  );
  assert.equal(contact.status, "unavailable");
  assert.equal(contact.errorCode, "BILLING.LIMIT.CREDITS_EXHAUSTED");
  assert.match(contact.message, /credits are exhausted/);
});

test("never returns an unverified email when no candidate has a verified one", async (t) => {
  await setApiKeyForTest(t);
  let searchCalls = 0;
  const request = async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/mixed_people/api_search")) {
      searchCalls += 1;
      return response({ people: [{ id: "first", has_email: true }] });
    }
    if (parsed.pathname.endsWith("/people/match")) {
      return response({ person: {
        id: "first", name: "Candidate", email: "unverified@example.com", email_status: "unverified",
        title: "Sales Manager", organization: { name: "Example Ltd" },
      } });
    }
    throw new Error(`Unexpected Apollo endpoint: ${parsed.pathname}`);
  };

  const [contact] = await lookupApolloContacts(
    [{
      id: "lead-1", website: "https://example.com", name: "Example Ltd",
      apollo: { status: "enriched", title: "Sales Manager", company: "Example Ltd" },
    }],
    { email: true, phone: false, role: true, skip: true },
    request,
  );

  assert.equal(searchCalls, 1);
  assert.equal(contact.email, undefined);
  assert.equal(contact.status, "partial");
});

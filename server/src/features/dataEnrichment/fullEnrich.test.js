import assert from "node:assert/strict";
import test from "node:test";
import { getFullEnrichResult, startFullEnrich } from "./fullEnrich.js";

async function withApiKey(t) {
  const previous = process.env.FULLENRICH_API_KEY;
  process.env.FULLENRICH_API_KEY = "test-fullenrich-key";
  t.after(() => {
    if (previous === undefined) delete process.env.FULLENRICH_API_KEY;
    else process.env.FULLENRICH_API_KEY = previous;
  });
}

test("starts an email-only FullEnrich lookup using supported identity fields", async (t) => {
  await withApiKey(t);
  const id = await startFullEnrich({
    first_name: "Jane",
    last_name: "Doe",
    domain: "example.com",
  }, "email", async (url, options) => {
    assert.equal(url.href, "https://app.fullenrich.com/api/v2/contact/enrich/bulk");
    assert.equal(options.headers.Authorization, "Bearer test-fullenrich-key");
    const body = JSON.parse(options.body);
    assert.deepEqual(body.data[0], {
      first_name: "Jane",
      last_name: "Doe",
      domain: "example.com",
      enrich_fields: ["contact.work_emails"],
    });
    return { ok: true, json: async () => ({ enrichment_id: "request-1" }) };
  });
  assert.equal(id, "request-1");
});

test("starts a phone-only lookup only when explicitly requested", async (t) => {
  await withApiKey(t);
  await startFullEnrich({ linkedin_url: "https://www.linkedin.com/in/jane-doe" }, "mobile", async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.deepEqual(body.data[0].enrich_fields, ["contact.phones"]);
    assert.equal(body.data[0].linkedin_url, "https://www.linkedin.com/in/jane-doe");
    return { ok: true, json: async () => ({ enrichment_id: "request-2" }) };
  });
});

test("requests work email and phone together without requesting personal email", async (t) => {
  await withApiKey(t);
  await startFullEnrich({ first_name: "Jane", last_name: "Doe", domain: "example.com" }, "both", async (_url, options) => {
    assert.deepEqual(JSON.parse(options.body).data[0].enrich_fields, ["contact.work_emails", "contact.phones"]);
    return { ok: true, json: async () => ({ enrichment_id: "combined-request" }) };
  });
});

test("recognizes in-progress and completed FullEnrich results", async (t) => {
  await withApiKey(t);
  const pending = await getFullEnrichResult("request-3", async () => ({
    ok: false,
    status: 400,
    json: async () => ({ code: "error.enrichment.in_progress" }),
  }));
  assert.deepEqual(pending, { status: "pending" });

  const completed = await getFullEnrichResult("request-3", async () => ({
    ok: true,
    json: async () => ({ status: "FINISHED", data: [{ contact_info: {} }], cost: { credits: 1 } }),
  }));
  assert.equal(completed.status, "finished");
  assert.equal(completed.credits, 1);
  assert.deepEqual(completed.record.contact_info, {});
});

test("does not start a provider request when the API key is missing", async (t) => {
  const previous = process.env.FULLENRICH_API_KEY;
  delete process.env.FULLENRICH_API_KEY;
  t.after(() => {
    if (previous !== undefined) process.env.FULLENRICH_API_KEY = previous;
  });
  await assert.rejects(
    startFullEnrich({ linkedin_url: "https://www.linkedin.com/in/jane-doe" }, "email"),
    /FullEnrich is not configured/,
  );
});

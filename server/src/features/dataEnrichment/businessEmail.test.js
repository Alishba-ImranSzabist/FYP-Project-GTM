import assert from "node:assert/strict";
import test from "node:test";
import { apolloPreviewKey } from "./apollo.js";
import { DataCollectionJob, Lead } from "./dataEnrichment.models.js";
import { enrichBusinessEmail } from "./dataEnrichment.service.js";

const leadId = "test-lead";
const contactKey = apolloPreviewKey(leadId);
const contactPath = `apolloPreview.${contactKey}`;
const runPath = `emailEnrichmentRuns.${contactKey}`;

function mockLookup(t, contact) {
  const job = {
    _id: "job-id", campaignId: "campaign-id", reviewRequired: true, status: "completed",
    sourceRuns: [{ source: "maps", preview: [{ sourceId: leadId, contactName: "Jane Doe", website: "https://example.com" }] }],
    apolloPreview: { [contactKey]: contact },
  };
  t.mock.method(DataCollectionJob, "findOne", () => ({ ...job, lean: async () => job }));
  t.mock.method(Lead, "findOne", () => ({ select: () => ({ lean: async () => null }) }));
  t.mock.method(Lead, "find", () => ({ sort: () => ({ lean: async () => [] }) }));
  const previous = process.env.FULLENRICH_API_KEY;
  process.env.FULLENRICH_API_KEY = "test-fullenrich-key";
  t.after(() => {
    if (previous === undefined) delete process.env.FULLENRICH_API_KEY;
    else process.env.FULLENRICH_API_KEY = previous;
  });
}

test("email-only enrichment starts and saves only work email", async (t) => {
  mockLookup(t, {});
  const updates = t.mock.method(DataCollectionJob, "updateOne", async () => ({ matchedCount: 1 }));
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    if (options.method === "POST") {
      assert.deepEqual(JSON.parse(options.body).data[0].enrich_fields, ["contact.work_emails"]);
      return Response.json({ enrichment_id: "email-request" });
    }
    return Response.json({ status: "FINISHED", data: [{ contact_info: {
      most_probable_work_email: { email: "jane@example.com", status: "DELIVERABLE" },
      most_probable_phone: { number: "+12025550123" },
    } }] });
  });

  await enrichBusinessEmail("user-id", "job-id", leadId, "fullenrich-email");

  assert.equal(updates.mock.calls[1].arguments[1].$set[`${contactPath}.emailLookup`].field, "email");
  const [filter, update] = updates.mock.calls[2].arguments;
  assert.equal(filter[runPath], "email-request");
  assert.equal(update.$set[`${contactPath}.email`], "jane@example.com");
  assert.equal(update.$set[`${contactPath}.mobile`], undefined);
});

test("an Apollo email needs no email lookup and a phone credit error leaves it intact", async (t) => {
  mockLookup(t, { email: "jane@example.com", emailSource: "Apollo" });
  const updates = t.mock.method(DataCollectionJob, "updateOne", async () => ({ matchedCount: 1 }));
  const fetchMock = t.mock.method(globalThis, "fetch", async (_url, options) => {
    assert.deepEqual(JSON.parse(options.body).data[0].enrich_fields, ["contact.phones"]);
    return Response.json({}, { status: 402 });
  });

  await enrichBusinessEmail("user-id", "job-id", leadId, "fullenrich-email");
  assert.equal(fetchMock.mock.callCount(), 0);
  await enrichBusinessEmail("user-id", "job-id", leadId, "fullenrich");

  assert.equal(fetchMock.mock.callCount(), 1);
  const [, update] = updates.mock.calls[1].arguments;
  assert.deepEqual(update.$set[`${contactPath}.emailLookup`], {
    source: "FullEnrich", field: "mobile", status: "unavailable",
    message: "FullEnrich does not have enough credits for this lookup.",
  });
  assert.equal(update.$set[`${contactPath}.email`], undefined);
  assert.equal(update.$unset[runPath], 1);
});

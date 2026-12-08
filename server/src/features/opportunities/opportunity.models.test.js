import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { OpportunityScan } from "./opportunity.models.js";

test("OpportunityScan requires an owner, active service, and bounded search results", () => {
  const valid = new OpportunityScan({
    userId: new mongoose.Types.ObjectId(),
    serviceId: new mongoose.Types.ObjectId(),
    service: { name: "Video editing", keywords: ["reels"] },
    queries: ['"video editing" hiring Karachi'],
    results: [{
      id: "a".repeat(24),
      name: "Looking for a video editor",
      handle: "example.com",
      sourceUrl: "https://example.com/request",
      domain: "example.com",
      match: 80,
      tier: "high",
    }],
  });

  assert.equal(valid.status, "starting");
  assert.equal(valid.validateSync(), undefined);

  valid.results[0].match = 101;
  assert.equal(valid.validateSync().errors["results.0.match"].kind, "max");
});

test("only one starting or running opportunity scan is allowed per user", () => {
  const uniqueActiveIndex = OpportunityScan.schema.indexes().find(([, options]) =>
    options.unique && options.partialFilterExpression?.status?.$in?.includes("running"));

  assert.ok(uniqueActiveIndex);
  assert.deepEqual(uniqueActiveIndex[0], { userId: 1 });
});

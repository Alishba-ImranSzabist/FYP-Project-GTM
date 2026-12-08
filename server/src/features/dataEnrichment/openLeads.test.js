import assert from "node:assert/strict";
import test from "node:test";
import { normalizeOpenLeadsResult } from "./openLeads.js";

test("keeps OpenLeads confidence and evidence for a safe candidate", () => {
  const result = normalizeOpenLeadsResult({
    email: "Jane.Doe@Acme.com",
    tier: "safe",
    confidence: "verified",
    score: 96,
    confidencePct: 96,
    evidence: "found",
    reasons: ["published on the company site"],
    signals: { groundtruth_exact: true },
    version: "5.28.0",
  });

  assert.equal(result.email, "jane.doe@acme.com");
  assert.equal(result.tier, "safe");
  assert.equal(result.evidence, "found");
  assert.deepEqual(result.reasons, ["published on the company site"]);
});

test("preserves an unconfirmed candidate as risky instead of marking it safe", () => {
  const result = normalizeOpenLeadsResult({
    email: "jane.doe@acme.com",
    tier: "risky",
    evidence: "guessed",
  });

  assert.equal(result.tier, "risky");
  assert.equal(result.evidence, "guessed");
});

test("rejects malformed OpenLeads results", () => {
  assert.throws(() => normalizeOpenLeadsResult({ email: "not-an-email", tier: "safe" }), /invalid email candidate/i);
  assert.throws(() => normalizeOpenLeadsResult({ email: "jane@acme.com", tier: "verified" }), /invalid email result/i);
});

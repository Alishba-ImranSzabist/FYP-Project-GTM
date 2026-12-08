import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { env } from "../../config/env.js";
import { ApiError } from "../../utils/ApiError.js";

const execFile = promisify(execFileCallback);
const bridgePath = fileURLToPath(new URL("./openleads_bridge.py", import.meta.url));
const maxOutputBytes = 128 * 1024;
const validTiers = new Set(["safe", "risky", "bad"]);

export function normalizeOpenLeadsResult(result) {
  if (!result || typeof result !== "object" || Array.isArray(result) ||
    !validTiers.has(result.tier)) {
    throw new ApiError(502, "OpenLeads returned an invalid email result.");
  }
  const email = typeof result.email === "string" ? result.email.trim().toLowerCase() : "";
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ApiError(502, "OpenLeads returned an invalid email candidate.");
  }
  return {
    email,
    tier: result.tier,
    confidence: typeof result.confidence === "string" ? result.confidence : "none",
    score: Number.isFinite(result.score) ? result.score : 0,
    confidencePct: Number.isFinite(result.confidencePct) ? result.confidencePct : 0,
    evidence: typeof result.evidence === "string" ? result.evidence : "none",
    reasons: Array.isArray(result.reasons)
      ? result.reasons.filter((reason) => typeof reason === "string").slice(0, 10)
      : [],
    signals: result.signals && typeof result.signals === "object" && !Array.isArray(result.signals)
      ? result.signals
      : {},
    version: typeof result.version === "string" ? result.version : "unknown",
  };
}

export async function findOpenLeadsEmail(name, domain) {
  let stdout;
  try {
    ({ stdout } = await execFile(
      env.contactEnrichment.openLeadsPython,
      [bridgePath, JSON.stringify({ name, domain })],
      {
        encoding: "utf8",
        timeout: 75_000,
        maxBuffer: maxOutputBytes,
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: "utf-8" },
      },
    ));
  } catch (error) {
    const stderr = String(error.stderr || "");
    console.error("[OpenLeads] Email lookup process failed", {
      code: error.code,
      signal: error.signal,
      pythonError: stderr.match(/^([\w.]+(?:Error|Exception)):/m)?.[1],
    });
    if (error.code === "ENOENT") {
      throw new ApiError(503, "Python was not found. Install OpenLeads and configure OPENLEADS_PYTHON.");
    }
    if (error.code === "EPERM" || error.code === "EACCES") {
      throw new ApiError(503, "The server does not have permission to launch Python for Guess email.");
    }
    if (/ModuleNotFoundError: No module named ['"]openleads['"]/.test(stderr)) {
      throw new ApiError(503, "OpenLeads is missing from the server's configured Python installation.");
    }
    if (/sqlite3\.OperationalError: unable to open database file/i.test(stderr)) {
      throw new ApiError(503, "OpenLeads could not open its local database. Check the server's folder permissions.");
    }
    if (error.killed || error.code === "ETIMEDOUT") {
      throw new ApiError(504, "OpenLeads email lookup timed out.");
    }
    throw new ApiError(502, "OpenLeads email lookup failed. Check the server logs.");
  }

  let result;
  try {
    result = JSON.parse(stdout);
  } catch {
    throw new ApiError(502, "OpenLeads returned an invalid response.");
  }
  return normalizeOpenLeadsResult(result);
}

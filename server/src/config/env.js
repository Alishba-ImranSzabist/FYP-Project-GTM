import { config } from "dotenv";
import { fileURLToPath } from "node:url";

// Load environment variables from server/.env (gitignored — kabhi commit na karein)
config({ path: fileURLToPath(new URL("../../.env", import.meta.url)) });

const required = ["MONGO_URI", "JWT_SECRET"];
const missing = required.filter((key) => !process.env[key]);
if (missing.length) {
  console.error(`Missing required environment variables: ${missing.join(", ")}`);
  console.error("Check server/.env and fill in the values.");
  process.exit(1);
}

const opportunityGoogleActors = ["apify~google-search-scraper", "eiv~google-search-scraper"];
const opportunityPrimaryActor = process.env.OPPORTUNITIES_GOOGLE_SEARCH_ACTOR_ID?.trim() ||
  opportunityGoogleActors[0];
if (!opportunityGoogleActors.includes(opportunityPrimaryActor)) {
  throw new Error("OPPORTUNITIES_GOOGLE_SEARCH_ACTOR_ID must be a supported Google Search actor.");
}
const opportunityFallbackValue = process.env.OPPORTUNITIES_GOOGLE_SEARCH_FALLBACK_ACTOR_IDS;
const opportunityFallbackActors = opportunityFallbackValue === undefined
  ? opportunityGoogleActors.filter((actorId) => actorId !== opportunityPrimaryActor)
  : opportunityFallbackValue.split(",").map((actorId) => actorId.trim()).filter(Boolean);
if (opportunityFallbackActors.some((actorId) =>
  !opportunityGoogleActors.includes(actorId) || actorId === opportunityPrimaryActor) ||
  new Set(opportunityFallbackActors).size !== opportunityFallbackActors.length) {
  throw new Error("OPPORTUNITIES_GOOGLE_SEARCH_FALLBACK_ACTOR_IDS must contain unique supported Google Search actors.");
}

export const env = Object.freeze({
  nodeEnv: process.env.NODE_ENV || "development",
  isProd: process.env.NODE_ENV === "production",
  port: Number(process.env.PORT) || 5000,
  mongoUri: process.env.MONGO_URI,
  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "7d",
  clientUrl: process.env.CLIENT_URL || "http://localhost:5173",
  adminInviteCode: process.env.ADMIN_INVITE_CODE || "",
  apify: {
    token: process.env.APIFY_TOKEN?.trim() || "",
    actorTimeoutSeconds: Number(process.env.APIFY_ACTOR_TIMEOUT_SECONDS) > 0
      ? Number(process.env.APIFY_ACTOR_TIMEOUT_SECONDS)
      : 900,
    opportunities: Object.freeze({
      primaryActorId: opportunityPrimaryActor,
      fallbackActorIds: Object.freeze(opportunityFallbackActors),
    }),
  },
  contactEnrichment: {
    fullEnrichApiKey: process.env.FULLENRICH_API_KEY?.trim() || "",
    openLeadsPython: process.env.OPENLEADS_PYTHON?.trim() || "python",
  },
  contactVerification: {
    whatsappActorId: process.env.APIFY_WHATSAPP_VALIDATOR_ACTOR_ID?.trim() || "njRI9qaTzWS5kwzeh",
    whatsappFallbackActorId: process.env.APIFY_WHATSAPP_FALLBACK_ACTOR_ID?.trim() || "",
    emailVerifierActorId: process.env.APIFY_EMAIL_VERIFIER_ACTOR_ID?.trim() || "rMMUYawDy2g1tELh2",
    emailFallbackActorId: process.env.APIFY_EMAIL_FALLBACK_ACTOR_ID?.trim() || "",
  },

  mail: {
    host: process.env.BREVO_SMTP_HOST,
    port: Number(process.env.BREVO_SMTP_PORT) || 587,
    secure: Number(process.env.BREVO_SMTP_PORT) === 465,
    user: process.env.BREVO_SMTP_USER,
    pass: process.env.BREVO_SMTP_KEY,
    from: process.env.MAIL_FROM,
  },

  otp: {
    ttlMinutes: Number(process.env.OTP_TTL_MINUTES) || 10,
    maxAttempts: Number(process.env.OTP_MAX_ATTEMPTS) || 5,
    cooldownSeconds: Number(process.env.OTP_COOLDOWN_SECONDS) || 60,
  },

  // AI keys stay on the server. Never expose these through VITE_ variables.
  // Provider credentials are server-only; never expose them through VITE_ variables.
  ai: {
    geminiApiKey: process.env.GEMINI_API_KEY || "",
    geminiModel: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
    compatibleApiKey: process.env.AI_API_KEY?.trim() || "",
    compatibleBaseUrl: process.env.AI_BASE_URL?.trim().replace(/\/+$/, "") || "",
    requestTimeoutMs: Number(process.env.AI_REQUEST_TIMEOUT_MS) > 0
      ? Math.min(Math.floor(Number(process.env.AI_REQUEST_TIMEOUT_MS)), 2147483647) || 90000
      : 90000,
    qwenTimeoutMs: Number(process.env.AI_QWEN_TIMEOUT_MS) > 0
      ? Math.min(Math.floor(Number(process.env.AI_QWEN_TIMEOUT_MS)), 2147483647) || 150000
      : 150000,
    maxOutputTokens: Number(process.env.AI_MAX_OUTPUT_TOKENS) || 4096,
  },
});

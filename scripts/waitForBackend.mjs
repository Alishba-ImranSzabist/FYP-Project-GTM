import { setTimeout as delay } from "node:timers/promises";

const healthUrl = process.argv[2] || "http://127.0.0.1:5000/api/health";
console.log("Waiting for the backend API...");

for (;;) {
  try {
    const response = await fetch(healthUrl, { signal: AbortSignal.timeout(2000) });
    if (response.ok && (await response.json()).success === true) {
      console.log("Backend ready. Starting the frontend.");
      break;
    }
  } catch {
    // MongoDB and Express may still be starting.
  }
  await delay(500);
}

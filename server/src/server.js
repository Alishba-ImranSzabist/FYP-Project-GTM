import { env } from "./config/env.js";
import { connectDB } from "./config/db.js";
import { verifyMailConnection } from "./config/mailer.js";
import app from "./app.js";

async function start() {
  try {
    await connectDB({ waitForDns: env.nodeEnv === "development" });
  } catch (err) {
    console.error("MongoDB connection failed:", err.message);
    process.exit(1);
  }

  app.listen(env.port, () => console.log(`Server running on port ${env.port}`));
  void checkMailConnection();
}

// Verify SMTP without delaying the API after the database is ready.
async function checkMailConnection() {
  let timer;
  try {
    await Promise.race([
      verifyMailConnection(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("timed out")), 8000);
      }),
    ]);
    console.log("SMTP (Brevo) verified");
  } catch (err) {
    console.warn(`SMTP not verified — OTP emails will fail until this is fixed: ${err.message}`);
  } finally {
    clearTimeout(timer);
  }
}

start();

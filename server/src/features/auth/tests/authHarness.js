import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import mongoose from "mongoose";
import nodemailer from "nodemailer";
import express from "express";

// Always target a newly generated local database. Never use credentials from .env.
export async function startAuthHarness({ serveClient = false } = {}) {
  const dbName = `gtm_auth_qa_${randomUUID().replaceAll("-", "")}`;
  Object.assign(process.env, {
    MONGO_URI: `mongodb://127.0.0.1:27017/${dbName}`,
    JWT_SECRET: randomUUID() + randomUUID(),
    JWT_EXPIRES_IN: "7d",
    ADMIN_INVITE_CODE: "QA-invite-only",
    OTP_TTL_MINUTES: "10",
    OTP_COOLDOWN_SECONDS: "60",
    OTP_MAX_ATTEMPTS: "5",
    BREVO_SMTP_HOST: "unused.invalid",
    BREVO_SMTP_PORT: "587",
    BREVO_SMTP_USER: "qa",
    BREVO_SMTP_KEY: "qa",
    MAIL_FROM: "qa@example.invalid",
    APIFY_TOKEN: "",
    APOLLO_API_KEY: "",
    FULLENRICH_API_KEY: "",
    GEMINI_API_KEY: "",
    AI_API_KEY: "",
    CLOUDFLARE_ACCOUNT_ID: "",
    CLOUDFLARE_API_TOKEN: "",
    NODE_ENV: "test",
    VERCEL: "0",
  });
  const messages = [];
  let mailDown = false;
  const originalTransport = nodemailer.createTransport;
  nodemailer.createTransport = () => ({
    sendMail: async (message) => {
      if (mailDown) throw new Error("Simulated SMTP outage");
      messages.push(message);
      return { messageId: randomUUID() };
    },
  });
  let server;
  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    if (server) await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
    try {
      if (mongoose.connection.readyState === 1 && mongoose.connection.name === dbName && mongoose.connection.host === "127.0.0.1") {
        await mongoose.connection.dropDatabase();
      }
    } finally {
      await mongoose.disconnect();
      nodemailer.createTransport = originalTransport;
    }
  }
  try {
    const { default: app } = await import("../../../app.js");
    const { User } = await import("../../users/user.model.js");
    const { Otp, OTP_PURPOSES } = await import("../otp.model.js");
    const { RevokedSession } = await import("../revokedSession.model.js");
    await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 4000 });
    await Promise.all(mongoose.modelNames().map((name) => mongoose.model(name).init()));
    app.set("trust proxy", 1); // test clients can exercise independent rate-limit buckets
    const host = express();
    if (serveClient) {
      const dist = fileURLToPath(new URL("../../../../../client/dist/", import.meta.url));
      host.use(express.static(dist));
      host.get(/^\/(?!api(?:\/|$)).*$/, (_req, res) => res.sendFile(path.join(dist, "index.html")));
    }
    host.use(app);
    server = await new Promise((resolve, reject) => {
      const instance = host.listen(0, "127.0.0.1", () => resolve(instance));
      instance.once("error", reject);
    });
    return {
      url: `http://127.0.0.1:${server.address().port}`, messages, User, Otp, OTP_PURPOSES, RevokedSession, close,
      setMailDown(value) { mailDown = value; },
      latestCode(email) {
        const message = messages.findLast((item) => item.to === email);
        if (!message) throw new Error("No simulated email for the test account.");
        return message.text.match(/^\d{6}$/m)[0];
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}

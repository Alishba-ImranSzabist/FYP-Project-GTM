import mongoose from "mongoose";
import { setTimeout as delay } from "node:timers/promises";
import { env } from "./env.js";

let connectionPromise;

export function connectDB({ waitForDns = false } = {}) {
  connectionPromise ??= openConnection(waitForDns).catch((error) => {
    connectionPromise = undefined;
    throw error;
  });
  return connectionPromise;
}

async function openConnection(waitForDns) {
  mongoose.set("strictQuery", true);
  const mongoUri = new URL(env.mongoUri);
  if (
    mongoUri.protocol === "mongodb+srv:" &&
    !mongoUri.searchParams.has("authSource")
  ) {
    mongoUri.searchParams.set("authSource", "admin");
  }
  for (let attempt = 1; ; attempt += 1) {
    try {
      await mongoose.connect(mongoUri.toString());
      break;
    } catch (error) {
      const temporaryDnsFailure = ["querySrv", "queryTxt"].includes(error.syscall) &&
        ["ECONNREFUSED", "ETIMEOUT", "ESERVFAIL"].includes(error.code);
      if (!temporaryDnsFailure || (!waitForDns && attempt >= 3)) throw error;
      const retrySeconds = Math.min(attempt, 15);
      console.warn(`MongoDB DNS lookup failed (${error.code}). Retrying in ${retrySeconds}s.`);
      await delay(retrySeconds * 1000);
    }
  }
  console.log(
    `MongoDB connected: ${mongoose.connection.host}/${mongoose.connection.name}`,
  );
}

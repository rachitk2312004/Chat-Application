import { createClient } from "redis";
import { env } from "./env.js";

let redisClient = null;

export async function connectRedis() {
  try {
    redisClient = createClient({ url: env.redisUrl });
    redisClient.on("error", () => {
      redisClient = null;
    });
    await redisClient.connect();
    return redisClient;
  } catch {
    redisClient = null;
    return null;
  }
}

export function getRedisClient() {
  return redisClient;
}

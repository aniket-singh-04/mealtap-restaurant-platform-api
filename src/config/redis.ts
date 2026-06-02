import Redis from "ioredis";
import type { RedisReply } from "rate-limit-redis";
import { ENV } from "./env";

/**
 * Check valid Redis URL
 */
const isValidRedisUrl = (url: string) =>
  url.startsWith("redis://") || url.startsWith("rediss://");

/**
 * Create a single shared Redis instance
 * - reused across requests
 * - safe for server/Lambda
 */
export const redis: Redis | null =
  ENV.REDIS_URL && isValidRedisUrl(ENV.REDIS_URL)
    ? new Redis(ENV.REDIS_URL, {
        maxRetriesPerRequest: 1,
        enableOfflineQueue: true,
        connectTimeout: 5000,
      })
    : null;

/**
 * Redis event logs (debugging only)
 */
if (redis) {
  redis.on("connect", () => console.log("[Redis] connecting..."));
  redis.on("ready", () => console.log("[Redis] ready"));
  redis.on("error", (err) =>
    console.warn("[Redis] error:", err.message)
  );
  redis.on("close", () => console.log("[Redis] connection closed"));
}

/**
 * Health check (safe)
 * - returns true if Redis works
 * - never throws
 */
export async function isRedisConnected(): Promise<boolean> {
  if (!redis) return false;

  try {
    await redis.ping();
    return true;
  } catch {
    return false;
  }
}

/**
 * Rate-limit-redis compatible command handler
 *
 * IMPORTANT:
 * - must NOT return fake values like 0
 * - must NOT swallow Redis response format
 * - if Redis fails → throw error so fallback works properly
 */
export const redisSendCommand = redis
  ? async (command: string, ...args: string[]) => {
      return redis.call(command, ...args) as Promise<RedisReply>;
    }
  : undefined;

import Redis from "ioredis";
import { ENV } from "./env";

/**
 * Shared Upstash Redis client (ioredis over TLS).
 *
 * Connection is created lazily and reused across warm Lambda invocations.
 * Set `REDIS_URL` to the "rediss://…" connection string from Upstash.
 *
 * When `REDIS_URL` is empty or invalid (local dev without Redis) the export
 * is `null` so callers fall-back to in-memory rate-limiting gracefully.
 */
const isValidRedisUrl = (url: string) =>
  url.startsWith("redis://") || url.startsWith("rediss://");

export const redis: Redis | null =
  ENV.REDIS_URL && isValidRedisUrl(ENV.REDIS_URL)
    ? new Redis(ENV.REDIS_URL, {
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        connectTimeout: 5_000,
        lazyConnect: true,
      })
    : null;

redis?.on("error", (err) => {
  console.warn("[Redis] connection error (rate-limiting will use in-memory fallback):", err.message);
});

/**
 * Helper: creates a `sendCommand` function compatible with `rate-limit-redis`.
 *
 * Wraps every call in a try-catch so a Redis outage never crashes the app —
 * the rate-limiter will simply skip the Redis increment and the request
 * proceeds as if there were no store configured.
 */
export const redisSendCommand = redis
  ? async (command: string, ...args: string[]): Promise<number> => {
      try {
        return (await (redis as Redis).call(command, ...args)) as number;
      } catch (err) {
        console.warn("[Redis] command failed, falling back to in-memory:", (err as Error).message);
        return 0;
      }
    }
  : undefined;


import { Redis } from '@upstash/redis';

/** Upstash's HTTP Redis client, configured from UPSTASH_REDIS_REST_URL/TOKEN. */
export const redis = Redis.fromEnv();

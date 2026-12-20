import type { RateLimitPolicy } from './types.js';

export interface RateLimitCheckResult {
	allowed: boolean;
	limit: number;
	remaining: number;
	resetEpochSeconds: number;
	retryAfterSeconds: number;
}

interface Bucket {
	timestamps: number[];
	lastSeen: number;
}

/**
 * In-memory sliding-window rate limiter with bounded bucket eviction.
 */
export class SlidingWindowRateLimiter {
	private buckets = new Map<string, Bucket>();
	private maxBuckets: number;

	constructor(maxBuckets = 10_000) {
		this.maxBuckets = maxBuckets;
	}

	public check(key: string, policy: RateLimitPolicy, nowMs = Date.now()): RateLimitCheckResult {
		const windowMs = Math.max(1, policy.window_seconds) * 1000;
		const limit = Math.max(1, policy.requests);
		const cutoff = nowMs - windowMs;

		let bucket = this.buckets.get(key);
		if (!bucket) {
			if (this.buckets.size >= this.maxBuckets) {
				this.evictOldest();
			}
			bucket = { timestamps: [], lastSeen: nowMs };
			this.buckets.set(key, bucket);
		}

		// Drop timestamps outside sliding window
		let firstValidIdx = 0;
		while (firstValidIdx < bucket.timestamps.length && bucket.timestamps[firstValidIdx]! <= cutoff) {
			firstValidIdx++;
		}
		if (firstValidIdx > 0) {
			bucket.timestamps.splice(0, firstValidIdx);
		}

		bucket.lastSeen = nowMs;

		if (bucket.timestamps.length >= limit) {
			const oldestInWindow = bucket.timestamps[0] ?? nowMs;
			const resetAtMs = oldestInWindow + windowMs;
			const retryAfterSeconds = Math.max(1, Math.ceil((resetAtMs - nowMs) / 1000));
			return {
				allowed: false,
				limit,
				remaining: 0,
				resetEpochSeconds: Math.ceil(resetAtMs / 1000),
				retryAfterSeconds,
			};
		}

		bucket.timestamps.push(nowMs);
		const remaining = Math.max(0, limit - bucket.timestamps.length);
		const oldest = bucket.timestamps[0] ?? nowMs;
		const resetEpochSeconds = Math.ceil((oldest + windowMs) / 1000);

		return {
			allowed: true,
			limit,
			remaining,
			resetEpochSeconds,
			retryAfterSeconds: 0,
		};
	}

	public clear(): void {
		this.buckets.clear();
	}

	private evictOldest(): void {
		let oldestKey: string | null = null;
		let oldestSeen = Infinity;
		for (const [k, b] of this.buckets.entries()) {
			if (b.lastSeen < oldestSeen) {
				oldestSeen = b.lastSeen;
				oldestKey = k;
			}
		}
		if (oldestKey !== null) {
			this.buckets.delete(oldestKey);
		}
	}
}

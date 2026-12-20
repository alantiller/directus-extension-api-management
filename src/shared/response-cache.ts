import { deepClone } from './object-utils.js';
import type { CachePolicy } from './types.js';

export interface CachedResponse {
	statusCode: number;
	headers: Record<string, string>;
	body: unknown;
	contentType: string;
	expiresAt: number;
	endpointId: string;
	apiId: string;
}

export class ResponseCache {
	private entries = new Map<string, CachedResponse>();
	private maxEntries: number;

	constructor(maxEntries = 1000) {
		this.maxEntries = maxEntries;
	}

	public buildKey(input: {
		endpointId: string;
		method: string;
		path: string;
		query: Record<string, unknown>;
		headers: Record<string, string>;
		subscriptionId?: string | null;
		policy: CachePolicy;
	}): string {
		const parts: string[] = [input.endpointId, input.method.toUpperCase(), input.path];

		if (input.policy.vary_by_query !== false) {
			const sortedQuery = Object.keys(input.query)
				.sort()
				.map((k) => `${k}=${JSON.stringify(input.query[k])}`)
				.join('&');
			parts.push(`q:${sortedQuery}`);
		}

		if (input.policy.vary_by_headers && input.policy.vary_by_headers.length > 0) {
			const hPart = input.policy.vary_by_headers
				.map((h) => `${h.toLowerCase()}=${input.headers[h.toLowerCase()] ?? ''}`)
				.join(';');
			parts.push(`h:${hPart}`);
		}

		if (input.policy.vary_by_subscription) {
			parts.push(`s:${input.subscriptionId ?? 'anon'}`);
		}

		return parts.join('|');
	}

	public get(key: string, nowMs = Date.now()): CachedResponse | null {
		const entry = this.entries.get(key);
		if (!entry) return null;

		if (entry.expiresAt <= nowMs) {
			this.entries.delete(key);
			return null;
		}

		// Refresh LRU recency
		this.entries.delete(key);
		this.entries.set(key, entry);

		return {
			...entry,
			headers: { ...entry.headers },
			body: deepClone(entry.body),
		};
	}

	public set(key: string, value: Omit<CachedResponse, 'expiresAt'>, ttlSeconds: number, nowMs = Date.now()): void {
		if (ttlSeconds <= 0) return;

		if (this.entries.size >= this.maxEntries && !this.entries.has(key)) {
			const firstKey = this.entries.keys().next().value;
			if (firstKey !== undefined) {
				this.entries.delete(firstKey);
			}
		}

		this.entries.set(key, {
			...value,
			headers: { ...value.headers },
			body: deepClone(value.body),
			expiresAt: nowMs + ttlSeconds * 1000,
		});
	}

	public invalidateEndpoint(endpointId: string): void {
		for (const [k, v] of this.entries.entries()) {
			if (v.endpointId === endpointId) {
				this.entries.delete(k);
			}
		}
	}

	public invalidateApi(apiId: string): void {
		for (const [k, v] of this.entries.entries()) {
			if (v.apiId === apiId) {
				this.entries.delete(k);
			}
		}
	}

	public clear(): void {
		this.entries.clear();
	}
}

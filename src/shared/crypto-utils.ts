import crypto from 'node:crypto';

export function generateId(): string {
	return crypto.randomUUID();
}

/**
 * Generates a high-entropy API key with a readable non-secret prefix for display & lookup hints.
 * Raw key format: `apim_live_<32 hex chars>` (128 bits of randomness).
 */
export function generateApiKey(prefix = 'apim_live_'): {
	rawKey: string;
	keyPrefix: string;
	keyHash: string;
} {
	const randomHex = crypto.randomBytes(24).toString('hex');
	const rawKey = `${prefix}${randomHex}`;
	const keyPrefix = `${rawKey.slice(0, prefix.length + 8)}...`;
	const keyHash = hashApiKey(rawKey);
	return { rawKey, keyPrefix, keyHash };
}

export function hashApiKey(rawKey: string): string {
	return crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
}

export function verifyApiKeyHash(rawKey: string, storedHash: string): boolean {
	const candidate = hashApiKey(rawKey);
	const a = Buffer.from(candidate, 'hex');
	const b = Buffer.from(storedHash, 'hex');
	if (a.length !== b.length || a.length === 0) return false;
	return crypto.timingSafeEqual(a, b);
}

/**
 * Verifies an HMAC-SHA256 webhook signature against the raw request payload.
 */
export function verifyHmacSha256(
	rawPayload: Buffer | string,
	secret: string,
	providedSignature: string,
	prefix = '',
): boolean {
	if (!secret || !providedSignature) return false;
	let candidate = providedSignature.trim();
	if (prefix) {
		if (!candidate.startsWith(prefix)) return false;
		candidate = candidate.slice(prefix.length);
	}

	const expected = crypto.createHmac('sha256', secret).update(rawPayload).digest('hex');
	const a = Buffer.from(candidate, 'utf8');
	const b = Buffer.from(expected, 'utf8');
	if (a.length !== b.length || a.length === 0) return false;
	return crypto.timingSafeEqual(a, b);
}

export function hashForMask(value: string): string {
	return 'sha256:' + crypto.createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 12);
}

/**
 * Directus 12.7.0 types `context.env` as `Record<string, unknown>`.
 * These helpers safely narrow environment values without `any` casts.
 */
export function getEnvString(env: Record<string, unknown>, key: string, fallback: string): string {
	const val = env[key];
	if (typeof val === 'string' && val.trim().length > 0) return val.trim();
	if (typeof val === 'number') return String(val);
	return fallback;
}

export function getEnvNumber(env: Record<string, unknown>, key: string, fallback: number): number {
	const val = env[key];
	if (typeof val === 'number' && Number.isFinite(val)) return val;
	if (typeof val === 'string' && val.trim().length > 0) {
		const parsed = Number(val);
		if (Number.isFinite(parsed)) return parsed;
	}
	return fallback;
}

export function getEnvBoolean(env: Record<string, unknown>, key: string, fallback: boolean): boolean {
	const val = env[key];
	if (typeof val === 'boolean') return val;
	if (typeof val === 'string') {
		const lower = val.trim().toLowerCase();
		if (lower === 'true' || lower === '1') return true;
		if (lower === 'false' || lower === '0') return false;
	}
	return fallback;
}

import type { Knex } from 'knex';
import { APIM_TABLES, HTTP_METHODS, type HttpMethod } from './constants.js';
import { generateApiKey, generateId } from './crypto-utils.js';
import { normalizePath, validateBasePath } from './path-matcher.js';
import type {
	ApiGlobalPolicies,
	ApimApi,
	ApimEndpoint,
	ApimLog,
	ApimSubscription,
	CachePolicy,
	CorsPolicy,
	HmacPolicy,
	InboundPolicy,
	IpFilterPolicy,
	MockPolicy,
	OutboundPolicy,
	PublicApimSubscription,
	RateLimitPolicy,
	TraceStep,
} from './types.js';

function safeJsonParse<T>(raw: unknown, fallback: T): T {
	if (raw === null || raw === undefined) return fallback;
	if (typeof raw === 'object') return raw as T;
	if (typeof raw !== 'string' || raw.trim() === '') return fallback;
	try {
		return JSON.parse(raw) as T;
	} catch {
		return fallback;
	}
}

function toBool(val: unknown): boolean {
	return val === true || val === 1 || val === '1' || val === 'true';
}

function slugify(name: string): string {
	return (
		name
			.toLowerCase()
			.trim()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-+|-+$/g, '') || 'api'
	);
}

function rowToApi(row: Record<string, unknown>): ApimApi {
	return {
		id: String(row['id']),
		name: String(row['name']),
		slug: String(row['slug']),
		description: row['description'] ? String(row['description']) : null,
		version: String(row['version'] ?? '1.0.0'),
		base_path: String(row['base_path']),
		status: (row['status'] as ApimApi['status']) ?? 'active',
		default_auth_mode: (row['default_auth_mode'] as ApimApi['default_auth_mode']) ?? 'none',
		expose_openapi: toBool(row['expose_openapi']),
		global_policies: safeJsonParse<ApiGlobalPolicies>(row['global_policies'], {}),
		date_created: String(row['date_created']),
		date_updated: String(row['date_updated']),
	};
}

function rowToEndpoint(row: Record<string, unknown>): ApimEndpoint {
	return {
		id: String(row['id']),
		api_id: String(row['api_id']),
		name: String(row['name']),
		description: row['description'] ? String(row['description']) : null,
		method: String(row['method'] ?? 'GET').toUpperCase() as HttpMethod,
		path: String(row['path'] ?? '/'),
		status: (row['status'] as ApimEndpoint['status']) ?? 'active',
		flow_id: row['flow_id'] ? String(row['flow_id']) : null,
		flow_trigger_type: (row['flow_trigger_type'] as ApimEndpoint['flow_trigger_type']) ?? 'operation',
		protect_direct_trigger: toBool(row['protect_direct_trigger']),
		accountability_mode: (row['accountability_mode'] as ApimEndpoint['accountability_mode']) ?? 'inherit',
		accountability_role: row['accountability_role'] ? String(row['accountability_role']) : null,
		auth_mode: (row['auth_mode'] as ApimEndpoint['auth_mode']) ?? null,
		allowed_roles: safeJsonParse<string[]>(row['allowed_roles'], []),
		hmac_config: safeJsonParse<HmacPolicy | null>(row['hmac_config'], null),
		rate_limit: safeJsonParse<RateLimitPolicy | null>(row['rate_limit'], null),
		ip_filter: safeJsonParse<IpFilterPolicy | null>(row['ip_filter'], null),
		cors: safeJsonParse<CorsPolicy | null>(row['cors'], null),
		inbound_policy: safeJsonParse<InboundPolicy>(row['inbound_policy'], {}),
		outbound_policy: safeJsonParse<OutboundPolicy>(row['outbound_policy'], {}),
		cache_policy: safeJsonParse<CachePolicy | null>(row['cache_policy'], null),
		mock_policy: safeJsonParse<MockPolicy | null>(row['mock_policy'], null),
		timeout_ms: Number(row['timeout_ms'] ?? 30000),
		async_mode: toBool(row['async_mode']),
		log_payloads: toBool(row['log_payloads']),
		date_created: String(row['date_created']),
		date_updated: String(row['date_updated']),
	};
}

function rowToSubscription(row: Record<string, unknown>): ApimSubscription {
	return {
		id: String(row['id']),
		name: String(row['name']),
		description: row['description'] ? String(row['description']) : null,
		key_prefix: String(row['key_prefix']),
		key_hash: String(row['key_hash']),
		status: (row['status'] as ApimSubscription['status']) ?? 'active',
		api_ids: safeJsonParse<string[]>(row['api_ids'], []),
		scopes: safeJsonParse<string[]>(row['scopes'], []),
		rate_limit_override: safeJsonParse<RateLimitPolicy | null>(row['rate_limit_override'], null),
		monthly_quota: row['monthly_quota'] !== null && row['monthly_quota'] !== undefined ? Number(row['monthly_quota']) : null,
		ip_allowlist: safeJsonParse<string[]>(row['ip_allowlist'], []),
		expires_at: row['expires_at'] ? String(row['expires_at']) : null,
		last_used_at: row['last_used_at'] ? String(row['last_used_at']) : null,
		usage_count: Number(row['usage_count'] ?? 0),
		date_created: String(row['date_created']),
		date_updated: String(row['date_updated']),
	};
}

export function toPublicSubscription(sub: ApimSubscription): PublicApimSubscription {
	const { key_hash: _omit, ...pub } = sub;
	return pub;
}

function rowToLog(row: Record<string, unknown>): ApimLog {
	return {
		id: String(row['id']),
		request_id: String(row['request_id']),
		api_id: row['api_id'] ? String(row['api_id']) : null,
		endpoint_id: row['endpoint_id'] ? String(row['endpoint_id']) : null,
		subscription_id: row['subscription_id'] ? String(row['subscription_id']) : null,
		flow_id: row['flow_id'] ? String(row['flow_id']) : null,
		method: String(row['method']),
		path: String(row['path']),
		status_code: Number(row['status_code']),
		duration_ms: Number(row['duration_ms'] ?? 0),
		flow_duration_ms:
			row['flow_duration_ms'] !== null && row['flow_duration_ms'] !== undefined
				? Number(row['flow_duration_ms'])
				: null,
		client_ip: row['client_ip'] ? String(row['client_ip']) : null,
		user_id: row['user_id'] ? String(row['user_id']) : null,
		cache_hit: toBool(row['cache_hit']),
		error_message: row['error_message'] ? String(row['error_message']) : null,
		request_summary: safeJsonParse<Record<string, unknown> | null>(row['request_summary'], null),
		response_summary: safeJsonParse<Record<string, unknown> | null>(row['response_summary'], null),
		trace: safeJsonParse<TraceStep[] | null>(row['trace'], null),
		date_created: String(row['date_created']),
	};
}

export class ApimRepository {
	constructor(private readonly db: Knex) {}

	// ---------------------------------------------------------------------------
	// APIs
	// ---------------------------------------------------------------------------
	public async listApis(): Promise<ApimApi[]> {
		const rows = await this.db(APIM_TABLES.APIS).select('*').orderBy('name', 'asc');
		return rows.map(rowToApi);
	}

	public async getApi(id: string): Promise<ApimApi | null> {
		const row = await this.db(APIM_TABLES.APIS).where({ id }).first();
		return row ? rowToApi(row) : null;
	}

	public async createApi(input: Partial<ApimApi>): Promise<ApimApi> {
		if (!input.name || !input.name.trim()) {
			throw new Error('API name is required.');
		}
		if (!input.base_path) {
			throw new Error('API base_path is required.');
		}

		const pathCheck = validateBasePath(input.base_path);
		if (!pathCheck.valid) {
			throw new Error(pathCheck.error);
		}

		const now = new Date().toISOString();
		const id = generateId();
		const slug = input.slug?.trim() ? slugify(input.slug) : slugify(input.name);

		const record = {
			id,
			name: input.name.trim(),
			slug,
			description: input.description ?? null,
			version: input.version?.trim() || '1.0.0',
			base_path: pathCheck.normalized,
			status: input.status ?? 'active',
			default_auth_mode: input.default_auth_mode ?? 'none',
			expose_openapi: input.expose_openapi ?? true,
			global_policies: JSON.stringify(input.global_policies ?? {}),
			date_created: now,
			date_updated: now,
		};

		await this.db(APIM_TABLES.APIS).insert(record);
		return rowToApi(record);
	}

	public async updateApi(id: string, input: Partial<ApimApi>): Promise<ApimApi | null> {
		const existing = await this.getApi(id);
		if (!existing) return null;

		const updates: Record<string, unknown> = {
			date_updated: new Date().toISOString(),
		};

		if (input.name !== undefined) updates['name'] = input.name.trim();
		if (input.slug !== undefined) updates['slug'] = slugify(input.slug);
		if (input.description !== undefined) updates['description'] = input.description;
		if (input.version !== undefined) updates['version'] = input.version.trim() || '1.0.0';
		if (input.base_path !== undefined) {
			const pathCheck = validateBasePath(input.base_path);
			if (!pathCheck.valid) throw new Error(pathCheck.error);
			updates['base_path'] = pathCheck.normalized;
		}
		if (input.status !== undefined) updates['status'] = input.status;
		if (input.default_auth_mode !== undefined) updates['default_auth_mode'] = input.default_auth_mode;
		if (input.expose_openapi !== undefined) updates['expose_openapi'] = Boolean(input.expose_openapi);
		if (input.global_policies !== undefined) updates['global_policies'] = JSON.stringify(input.global_policies);

		await this.db(APIM_TABLES.APIS).where({ id }).update(updates);
		return this.getApi(id);
	}

	public async deleteApi(id: string): Promise<boolean> {
		await this.db(APIM_TABLES.ENDPOINTS).where({ api_id: id }).delete();
		const deleted = await this.db(APIM_TABLES.APIS).where({ id }).delete();
		return deleted > 0;
	}

	// ---------------------------------------------------------------------------
	// Endpoints
	// ---------------------------------------------------------------------------
	public async listEndpoints(apiId?: string): Promise<ApimEndpoint[]> {
		const query = this.db(APIM_TABLES.ENDPOINTS).select('*').orderBy(['path', 'method']);
		if (apiId) query.where({ api_id: apiId });
		const rows = await query;
		return rows.map(rowToEndpoint);
	}

	public async getEndpoint(id: string): Promise<ApimEndpoint | null> {
		const row = await this.db(APIM_TABLES.ENDPOINTS).where({ id }).first();
		return row ? rowToEndpoint(row) : null;
	}

	public async createEndpoint(input: Partial<ApimEndpoint>): Promise<ApimEndpoint> {
		if (!input.api_id) throw new Error('api_id is required.');
		if (!input.name || !input.name.trim()) throw new Error('Endpoint name is required.');

		const parentApi = await this.getApi(input.api_id);
		if (!parentApi) throw new Error(`Parent API "${input.api_id}" not found.`);

		const method = String(input.method ?? 'GET').toUpperCase() as HttpMethod;
		if (!HTTP_METHODS.includes(method)) {
			throw new Error(`Unsupported HTTP method "${method}".`);
		}

		const normalizedPath = normalizePath(input.path ?? '/');
		const now = new Date().toISOString();
		const id = generateId();

		const record = {
			id,
			api_id: input.api_id,
			name: input.name.trim(),
			description: input.description ?? null,
			method,
			path: normalizedPath,
			status: input.status ?? 'active',
			flow_id: input.flow_id ?? null,
			flow_trigger_type: input.flow_trigger_type ?? 'operation',
			protect_direct_trigger: Boolean(input.protect_direct_trigger ?? false),
			accountability_mode: input.accountability_mode ?? 'inherit',
			accountability_role: input.accountability_role ?? null,
			auth_mode: input.auth_mode ?? null,
			allowed_roles: JSON.stringify(input.allowed_roles ?? []),
			hmac_config: input.hmac_config ? JSON.stringify(input.hmac_config) : null,
			rate_limit: input.rate_limit ? JSON.stringify(input.rate_limit) : null,
			ip_filter: input.ip_filter ? JSON.stringify(input.ip_filter) : null,
			cors: input.cors ? JSON.stringify(input.cors) : null,
			inbound_policy: JSON.stringify(input.inbound_policy ?? {}),
			outbound_policy: JSON.stringify(input.outbound_policy ?? {}),
			cache_policy: input.cache_policy ? JSON.stringify(input.cache_policy) : null,
			mock_policy: input.mock_policy ? JSON.stringify(input.mock_policy) : null,
			timeout_ms: Math.max(500, Math.min(300_000, Number(input.timeout_ms ?? 30000))),
			async_mode: Boolean(input.async_mode ?? false),
			log_payloads: Boolean(input.log_payloads ?? false),
			date_created: now,
			date_updated: now,
		};

		await this.db(APIM_TABLES.ENDPOINTS).insert(record);
		return rowToEndpoint(record);
	}

	public async updateEndpoint(id: string, input: Partial<ApimEndpoint>): Promise<ApimEndpoint | null> {
		const existing = await this.getEndpoint(id);
		if (!existing) return null;

		const updates: Record<string, unknown> = {
			date_updated: new Date().toISOString(),
		};

		if (input.api_id !== undefined) updates['api_id'] = input.api_id;
		if (input.name !== undefined) updates['name'] = input.name.trim();
		if (input.description !== undefined) updates['description'] = input.description;
		if (input.method !== undefined) {
			const method = String(input.method).toUpperCase() as HttpMethod;
			if (!HTTP_METHODS.includes(method)) throw new Error(`Unsupported HTTP method "${method}".`);
			updates['method'] = method;
		}
		if (input.path !== undefined) updates['path'] = normalizePath(input.path);
		if (input.status !== undefined) updates['status'] = input.status;
		if (input.flow_id !== undefined) updates['flow_id'] = input.flow_id;
		if (input.flow_trigger_type !== undefined) updates['flow_trigger_type'] = input.flow_trigger_type;
		if (input.protect_direct_trigger !== undefined)
			updates['protect_direct_trigger'] = Boolean(input.protect_direct_trigger);
		if (input.accountability_mode !== undefined) updates['accountability_mode'] = input.accountability_mode;
		if (input.accountability_role !== undefined) updates['accountability_role'] = input.accountability_role;
		if (input.auth_mode !== undefined) updates['auth_mode'] = input.auth_mode;
		if (input.allowed_roles !== undefined) updates['allowed_roles'] = JSON.stringify(input.allowed_roles ?? []);
		if (input.hmac_config !== undefined)
			updates['hmac_config'] = input.hmac_config ? JSON.stringify(input.hmac_config) : null;
		if (input.rate_limit !== undefined)
			updates['rate_limit'] = input.rate_limit ? JSON.stringify(input.rate_limit) : null;
		if (input.ip_filter !== undefined)
			updates['ip_filter'] = input.ip_filter ? JSON.stringify(input.ip_filter) : null;
		if (input.cors !== undefined) updates['cors'] = input.cors ? JSON.stringify(input.cors) : null;
		if (input.inbound_policy !== undefined) updates['inbound_policy'] = JSON.stringify(input.inbound_policy ?? {});
		if (input.outbound_policy !== undefined) updates['outbound_policy'] = JSON.stringify(input.outbound_policy ?? {});
		if (input.cache_policy !== undefined)
			updates['cache_policy'] = input.cache_policy ? JSON.stringify(input.cache_policy) : null;
		if (input.mock_policy !== undefined)
			updates['mock_policy'] = input.mock_policy ? JSON.stringify(input.mock_policy) : null;
		if (input.timeout_ms !== undefined)
			updates['timeout_ms'] = Math.max(500, Math.min(300_000, Number(input.timeout_ms)));
		if (input.async_mode !== undefined) updates['async_mode'] = Boolean(input.async_mode);
		if (input.log_payloads !== undefined) updates['log_payloads'] = Boolean(input.log_payloads);

		await this.db(APIM_TABLES.ENDPOINTS).where({ id }).update(updates);
		return this.getEndpoint(id);
	}

	public async deleteEndpoint(id: string): Promise<boolean> {
		const deleted = await this.db(APIM_TABLES.ENDPOINTS).where({ id }).delete();
		return deleted > 0;
	}

	// ---------------------------------------------------------------------------
	// Subscriptions / API Keys
	// ---------------------------------------------------------------------------
	public async listSubscriptionsInternal(): Promise<ApimSubscription[]> {
		const rows = await this.db(APIM_TABLES.SUBSCRIPTIONS).select('*').orderBy('date_created', 'desc');
		return rows.map(rowToSubscription);
	}

	public async listSubscriptions(): Promise<PublicApimSubscription[]> {
		const subs = await this.listSubscriptionsInternal();
		return subs.map(toPublicSubscription);
	}

	public async getSubscriptionInternal(id: string): Promise<ApimSubscription | null> {
		const row = await this.db(APIM_TABLES.SUBSCRIPTIONS).where({ id }).first();
		return row ? rowToSubscription(row) : null;
	}

	public async createSubscription(
		input: Partial<PublicApimSubscription>,
	): Promise<{ subscription: PublicApimSubscription; raw_key: string }> {
		if (!input.name || !input.name.trim()) throw new Error('Subscription name is required.');

		const { rawKey, keyPrefix, keyHash } = generateApiKey();
		const now = new Date().toISOString();
		const id = generateId();

		const record = {
			id,
			name: input.name.trim(),
			description: input.description ?? null,
			key_prefix: keyPrefix,
			key_hash: keyHash,
			status: input.status ?? 'active',
			api_ids: JSON.stringify(input.api_ids ?? []),
			scopes: JSON.stringify(input.scopes ?? []),
			rate_limit_override: input.rate_limit_override ? JSON.stringify(input.rate_limit_override) : null,
			monthly_quota: input.monthly_quota ?? null,
			ip_allowlist: JSON.stringify(input.ip_allowlist ?? []),
			expires_at: input.expires_at ?? null,
			last_used_at: null,
			usage_count: 0,
			date_created: now,
			date_updated: now,
		};

		await this.db(APIM_TABLES.SUBSCRIPTIONS).insert(record);
		return {
			subscription: toPublicSubscription(rowToSubscription(record)),
			raw_key: rawKey,
		};
	}

	public async updateSubscription(
		id: string,
		input: Partial<PublicApimSubscription>,
	): Promise<PublicApimSubscription | null> {
		const existing = await this.getSubscriptionInternal(id);
		if (!existing) return null;

		const updates: Record<string, unknown> = {
			date_updated: new Date().toISOString(),
		};

		if (input.name !== undefined) updates['name'] = input.name.trim();
		if (input.description !== undefined) updates['description'] = input.description;
		if (input.status !== undefined) updates['status'] = input.status;
		if (input.api_ids !== undefined) updates['api_ids'] = JSON.stringify(input.api_ids ?? []);
		if (input.scopes !== undefined) updates['scopes'] = JSON.stringify(input.scopes ?? []);
		if (input.rate_limit_override !== undefined) {
			updates['rate_limit_override'] = input.rate_limit_override
				? JSON.stringify(input.rate_limit_override)
				: null;
		}
		if (input.monthly_quota !== undefined) updates['monthly_quota'] = input.monthly_quota;
		if (input.ip_allowlist !== undefined) updates['ip_allowlist'] = JSON.stringify(input.ip_allowlist ?? []);
		if (input.expires_at !== undefined) updates['expires_at'] = input.expires_at;

		await this.db(APIM_TABLES.SUBSCRIPTIONS).where({ id }).update(updates);
		const updated = await this.getSubscriptionInternal(id);
		return updated ? toPublicSubscription(updated) : null;
	}

	public async rotateSubscriptionKey(
		id: string,
	): Promise<{ subscription: PublicApimSubscription; raw_key: string } | null> {
		const existing = await this.getSubscriptionInternal(id);
		if (!existing) return null;

		const { rawKey, keyPrefix, keyHash } = generateApiKey();
		const now = new Date().toISOString();

		await this.db(APIM_TABLES.SUBSCRIPTIONS).where({ id }).update({
			key_prefix: keyPrefix,
			key_hash: keyHash,
			date_updated: now,
		});

		const updated = await this.getSubscriptionInternal(id);
		if (!updated) return null;
		return { subscription: toPublicSubscription(updated), raw_key: rawKey };
	}

	public async deleteSubscription(id: string): Promise<boolean> {
		const deleted = await this.db(APIM_TABLES.SUBSCRIPTIONS).where({ id }).delete();
		return deleted > 0;
	}

	public async recordSubscriptionUsage(id: string): Promise<void> {
		await this.db(APIM_TABLES.SUBSCRIPTIONS)
			.where({ id })
			.update({
				last_used_at: new Date().toISOString(),
				usage_count: this.db.raw('usage_count + 1'),
			});
	}

	public async countMonthlySubscriptionCalls(subscriptionId: string): Promise<number> {
		const startOfMonth = new Date();
		startOfMonth.setUTCDate(1);
		startOfMonth.setUTCHours(0, 0, 0, 0);

		const row = await this.db(APIM_TABLES.LOGS)
			.where({ subscription_id: subscriptionId })
			.andWhere('date_created', '>=', startOfMonth.toISOString())
			.count<{ count: string | number }>('* as count')
			.first();

		return Number(row?.count ?? 0);
	}

	// ---------------------------------------------------------------------------
	// Logs & Analytics
	// ---------------------------------------------------------------------------
	public async insertLog(entry: Omit<ApimLog, 'id' | 'date_created'>): Promise<void> {
		await this.db(APIM_TABLES.LOGS).insert({
			id: generateId(),
			request_id: entry.request_id,
			api_id: entry.api_id,
			endpoint_id: entry.endpoint_id,
			subscription_id: entry.subscription_id,
			flow_id: entry.flow_id,
			method: entry.method,
			path: entry.path.slice(0, 512),
			status_code: entry.status_code,
			duration_ms: Math.round(entry.duration_ms),
			flow_duration_ms: entry.flow_duration_ms !== null ? Math.round(entry.flow_duration_ms) : null,
			client_ip: entry.client_ip,
			user_id: entry.user_id,
			cache_hit: entry.cache_hit,
			error_message: entry.error_message,
			request_summary: entry.request_summary ? JSON.stringify(entry.request_summary) : null,
			response_summary: entry.response_summary ? JSON.stringify(entry.response_summary) : null,
			trace: entry.trace ? JSON.stringify(entry.trace) : null,
			date_created: new Date().toISOString(),
		});
	}

	public async queryLogs(params: {
		api_id?: string;
		endpoint_id?: string;
		status_min?: number;
		status_max?: number;
		method?: string;
		search?: string;
		limit?: number;
		offset?: number;
	}): Promise<{ data: ApimLog[]; total: number }> {
		const limit = Math.max(1, Math.min(200, params.limit ?? 50));
		const offset = Math.max(0, params.offset ?? 0);

		const applyFilters = (q: Knex.QueryBuilder) => {
			if (params.api_id) q.where('api_id', params.api_id);
			if (params.endpoint_id) q.where('endpoint_id', params.endpoint_id);
			if (params.method) q.where('method', params.method.toUpperCase());
			if (params.status_min !== undefined) q.where('status_code', '>=', params.status_min);
			if (params.status_max !== undefined) q.where('status_code', '<=', params.status_max);
			if (params.search && params.search.trim()) {
				const term = `%${params.search.trim()}%`;
				q.where((builder) => {
					builder.where('path', 'like', term).orWhere('request_id', 'like', term).orWhere('error_message', 'like', term);
				});
			}
			return q;
		};

		const countRow = await applyFilters(this.db(APIM_TABLES.LOGS)).count<{ count: string | number }>('* as count').first();
		const rows = await applyFilters(this.db(APIM_TABLES.LOGS))
			.select('*')
			.orderBy('date_created', 'desc')
			.limit(limit)
			.offset(offset);

		return {
			data: rows.map(rowToLog),
			total: Number(countRow?.count ?? 0),
		};
	}

	public async getLog(id: string): Promise<ApimLog | null> {
		const row = await this.db(APIM_TABLES.LOGS).where({ id }).first();
		return row ? rowToLog(row) : null;
	}

	public async pruneLogsOlderThan(days: number): Promise<number> {
		const cutoff = new Date(Date.now() - Math.max(1, days) * 86_400_000).toISOString();
		return this.db(APIM_TABLES.LOGS).where('date_created', '<', cutoff).delete();
	}

	public async clearAllLogs(): Promise<number> {
		return this.db(APIM_TABLES.LOGS).delete();
	}

	public async getStats24h(): Promise<{
		requests_24h: number;
		errors_24h: number;
		cache_hits_24h: number;
		avg_duration_ms: number;
	}> {
		const since = new Date(Date.now() - 86_400_000).toISOString();
		const rows = await this.db(APIM_TABLES.LOGS)
			.select('status_code', 'duration_ms', 'cache_hit')
			.where('date_created', '>=', since);

		if (rows.length === 0) {
			return { requests_24h: 0, errors_24h: 0, cache_hits_24h: 0, avg_duration_ms: 0 };
		}

		let errors = 0;
		let cacheHits = 0;
		let totalDuration = 0;

		for (const r of rows) {
			if (Number(r['status_code']) >= 400) errors++;
			if (toBool(r['cache_hit'])) cacheHits++;
			totalDuration += Number(r['duration_ms'] ?? 0);
		}

		return {
			requests_24h: rows.length,
			errors_24h: errors,
			cache_hits_24h: cacheHits,
			avg_duration_ms: Math.round(totalDuration / rows.length),
		};
	}
}

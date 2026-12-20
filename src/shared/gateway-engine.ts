import { APIM_HEADERS, REDACTED_HEADERS } from './constants.js';
import { generateId, hashApiKey, verifyApiKeyHash, verifyHmacSha256 } from './crypto-utils.js';
import type { DirectusFlowBridge } from './flow-bridge.js';
import { deepClone, isPlainObject } from './object-utils.js';
import { generateOpenApiSpec } from './openapi-generator.js';
import { compileRouteTable, joinPaths, matchRoute, normalizePath, type CompiledRoute } from './path-matcher.js';
import { runInboundPolicies, runOutboundPolicies } from './policy-engine.js';
import { SlidingWindowRateLimiter } from './rate-limiter.js';
import { toPublicSubscription, type ApimRepository } from './repository.js';
import { ResponseCache } from './response-cache.js';
import type {
	ApimApi,
	ApimEndpoint,
	ApimSubscription,
	CorsPolicy,
	GatewayExecutionResult,
	GatewayRequestInput,
	IpFilterPolicy,
	PublicApimSubscription,
	RateLimitPolicy,
	TraceStep,
} from './types.js';

export interface GatewaySnapshot {
	apis: ApimApi[];
	endpoints: ApimEndpoint[];
	subscriptions: ApimSubscription[];
	subscriptionsByHash: Map<string, ApimSubscription>;
	routes: CompiledRoute[];
	protectedFlowIds: Set<string>;
	loadedAt: number;
}

function normalizeHeaders(raw: Record<string, string | string[] | undefined>): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(raw)) {
		if (v === undefined) continue;
		out[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
	}
	return out;
}

function redactHeadersForLog(headers: Record<string, string>): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(headers)) {
		out[k] = REDACTED_HEADERS.has(k.toLowerCase()) ? '[REDACTED]' : v;
	}
	return out;
}

function buildCorsHeaders(policy: CorsPolicy | undefined, requestOrigin: string | undefined): Record<string, string> {
	if (!policy || !policy.enabled) return {};

	const headers: Record<string, string> = {};
	const allowAll = policy.allow_origins.includes('*');

	if (allowAll && !policy.allow_credentials) {
		headers['access-control-allow-origin'] = '*';
	} else if (requestOrigin && (allowAll || policy.allow_origins.includes(requestOrigin))) {
		headers['access-control-allow-origin'] = requestOrigin;
		headers['vary'] = 'Origin';
	} else if (!requestOrigin && allowAll) {
		headers['access-control-allow-origin'] = '*';
	} else {
		return {};
	}

	if (policy.allow_credentials) {
		headers['access-control-allow-credentials'] = 'true';
	}
	if (policy.allow_methods && policy.allow_methods.length > 0) {
		headers['access-control-allow-methods'] = policy.allow_methods.join(', ');
	} else {
		headers['access-control-allow-methods'] = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
	}
	if (policy.allow_headers && policy.allow_headers.length > 0) {
		headers['access-control-allow-headers'] = policy.allow_headers.join(', ');
	} else {
		headers['access-control-allow-headers'] = `Content-Type, Authorization, ${APIM_HEADERS.API_KEY}, ${APIM_HEADERS.SUBSCRIPTION_KEY}`;
	}
	if (policy.expose_headers && policy.expose_headers.length > 0) {
		headers['access-control-expose-headers'] = policy.expose_headers.join(', ');
	}
	if (policy.max_age !== undefined) {
		headers['access-control-max-age'] = String(policy.max_age);
	}

	return headers;
}

function checkIpAllowed(clientIp: string | null, policy?: IpFilterPolicy | null): { allowed: boolean; reason?: string } {
	if (!policy || !policy.enabled) return { allowed: true };
	const ip = (clientIp ?? '').trim();

	if (policy.denylist && policy.denylist.length > 0) {
		if (policy.denylist.some((entry) => matchesIpEntry(ip, entry))) {
			return { allowed: false, reason: `Client IP "${ip || 'unknown'}" is denied by IP policy.` };
		}
	}

	if (policy.allowlist && policy.allowlist.length > 0) {
		if (!ip || !policy.allowlist.some((entry) => matchesIpEntry(ip, entry))) {
			return { allowed: false, reason: `Client IP "${ip || 'unknown'}" is not in the allowed IP list.` };
		}
	}

	return { allowed: true };
}

function matchesIpEntry(ip: string, rule: string): boolean {
	const cleanRule = rule.trim();
	if (!cleanRule) return false;
	if (cleanRule === '*') return true;
	const cleanIp = ip.replace(/^::ffff:/, '');
	const normalizedRule = cleanRule.replace(/^::ffff:/, '');
	if (normalizedRule.endsWith('*')) {
		return cleanIp.startsWith(normalizedRule.slice(0, -1));
	}
	return cleanIp === normalizedRule;
}

export class ApimGatewayEngine {
	public readonly rateLimiter = new SlidingWindowRateLimiter();
	public readonly cache = new ResponseCache();

	constructor(
		private readonly repository: ApimRepository,
		private readonly flowBridge: DirectusFlowBridge,
		private readonly getSnapshot: () => Promise<GatewaySnapshot>,
		private readonly publicUrl = 'http://localhost:8055',
		private readonly logger?: { error: (err: unknown, msg?: string) => void },
	) {}

	public static buildSnapshot(
		apis: ApimApi[],
		endpoints: ApimEndpoint[],
		subscriptions: ApimSubscription[],
	): GatewaySnapshot {
		const subscriptionsByHash = new Map<string, ApimSubscription>();
		for (const sub of subscriptions) {
			subscriptionsByHash.set(sub.key_hash, sub);
		}

		const routes = compileRouteTable(apis, endpoints);
		const protectedFlowIds = new Set<string>();
		const activeApiIds = new Set(apis.filter((a) => a.status !== 'inactive').map((a) => a.id));

		for (const ep of endpoints) {
			if (
				ep.status === 'active' &&
				activeApiIds.has(ep.api_id) &&
				ep.protect_direct_trigger &&
				ep.flow_id
			) {
				protectedFlowIds.add(ep.flow_id);
			}
		}

		return {
			apis,
			endpoints,
			subscriptions,
			subscriptionsByHash,
			routes,
			protectedFlowIds,
			loadedAt: Date.now(),
		};
	}

	public async handleRequest(input: GatewayRequestInput): Promise<GatewayExecutionResult> {
		const startTotal = performance.now();
		const requestId = generateId();
		const trace: TraceStep[] = [];
		const headers = normalizeHeaders(input.headers);
		const normalizedPath = normalizePath(input.path);
		const method = input.method.toUpperCase();
		const snapshot = await this.getSnapshot();

		// 0. Public per-API OpenAPI specification endpoint (`GET <base_path>/openapi.json`)
		if (method === 'GET') {
			for (const api of snapshot.apis) {
				if (api.status === 'inactive' || !api.expose_openapi) continue;
				if (normalizedPath === joinPaths(api.base_path, '/openapi.json')) {
					const apiEndpoints = snapshot.endpoints.filter((e) => e.api_id === api.id);
					const spec = generateOpenApiSpec({
						apis: [api],
						endpoints: apiEndpoints,
						serverUrl: this.publicUrl,
					});
					return {
						matched: true,
						requestId,
						statusCode: 200,
						headers: {
							[APIM_HEADERS.REQUEST_ID]: requestId,
							[APIM_HEADERS.API_NAME]: api.slug,
							'cache-control': 'no-cache',
						},
						body: spec,
						contentType: 'application/json',
						durationMs: roundMs(performance.now() - startTotal),
						flowDurationMs: null,
						cacheHit: false,
						api,
						trace,
					};
				}
			}
		}

		// 1. Route Matching
		const tRoute = performance.now();
		const { match, pathMatchedOtherMethods } = matchRoute(snapshot.routes, method, normalizedPath);

		// Handle CORS preflight OPTIONS automatically if path matches another method
		if (!match && method === 'OPTIONS' && pathMatchedOtherMethods.length > 0) {
			const candidateRoute = snapshot.routes.find((r) => r.regex.test(normalizedPath));
			const corsPolicy = candidateRoute?.endpoint.cors ?? candidateRoute?.api.global_policies?.cors;
			const corsHeaders = buildCorsHeaders(corsPolicy, headers['origin']);
			return {
				matched: true,
				requestId,
				statusCode: 204,
				headers: {
					[APIM_HEADERS.REQUEST_ID]: requestId,
					allow: [...pathMatchedOtherMethods, 'OPTIONS'].join(', '),
					...corsHeaders,
				},
				body: null,
				contentType: 'text/plain',
				durationMs: roundMs(performance.now() - startTotal),
				flowDurationMs: null,
				cacheHit: false,
				api: candidateRoute?.api,
				trace,
			};
		}

		// Path exists in APIM but HTTP method is not registered -> 405 Method Not Allowed
		if (!match && pathMatchedOtherMethods.length > 0) {
			return {
				matched: true,
				requestId,
				statusCode: 405,
				headers: {
					[APIM_HEADERS.REQUEST_ID]: requestId,
					allow: [...pathMatchedOtherMethods, 'OPTIONS'].join(', '),
				},
				body: {
					error: {
						code: 'APIM_METHOD_NOT_ALLOWED',
						message: `Method ${method} is not allowed on "${normalizedPath}". Allowed: ${pathMatchedOtherMethods.join(', ')}.`,
					},
				},
				contentType: 'application/json',
				durationMs: roundMs(performance.now() - startTotal),
				flowDurationMs: null,
				cacheHit: false,
				trace,
			};
		}

		if (!match) {
			return {
				matched: false,
				requestId,
				statusCode: 404,
				headers: {},
				body: null,
				contentType: 'application/json',
				durationMs: roundMs(performance.now() - startTotal),
				flowDurationMs: null,
				cacheHit: false,
				trace,
			};
		}

		const { route, params } = match;
		const { api, endpoint } = route;

		trace.push({
			stage: 'route',
			status: 'ok',
			duration_ms: roundMs(performance.now() - tRoute),
			message: `Matched ${endpoint.method} ${route.fullPath} (${api.name} / ${endpoint.name})`,
			details: { apiId: api.id, endpointId: endpoint.id, params },
		});

		const baseResponseHeaders: Record<string, string> = {
			[APIM_HEADERS.REQUEST_ID]: requestId,
			[APIM_HEADERS.API_NAME]: api.slug,
			[APIM_HEADERS.ENDPOINT_ID]: endpoint.id,
		};

		if (api.status === 'deprecated') {
			baseResponseHeaders['deprecation'] = 'true';
		}

		// 2. CORS Policy
		const tCors = performance.now();
		const effectiveCors = endpoint.cors ?? api.global_policies?.cors;
		const corsHeaders = buildCorsHeaders(effectiveCors, headers['origin']);
		Object.assign(baseResponseHeaders, corsHeaders);
		trace.push({
			stage: 'cors',
			status: effectiveCors?.enabled ? 'ok' : 'skipped',
			duration_ms: roundMs(performance.now() - tCors),
		});

		// Helper to finalize + audit-log errors/responses cleanly
		const finalize = (res: {
			statusCode: number;
			headers?: Record<string, string>;
			body: unknown;
			contentType?: string;
			flowDurationMs?: number | null;
			cacheHit?: boolean;
			subscription?: PublicApimSubscription;
			errorMessage?: string;
		}): GatewayExecutionResult => {
			const durationMs = roundMs(performance.now() - startTotal);
			const finalResult: GatewayExecutionResult = {
				matched: true,
				requestId,
				statusCode: res.statusCode,
				headers: { ...baseResponseHeaders, ...(res.headers ?? {}) },
				body: res.body,
				contentType: res.contentType ?? 'application/json',
				durationMs,
				flowDurationMs: res.flowDurationMs ?? null,
				cacheHit: res.cacheHit ?? false,
				api,
				endpoint,
				subscription: res.subscription,
				trace,
				errorMessage: res.errorMessage,
			};

			// Persist audit log asynchronously (skip persisting dry-run trace unless desired — we log real & test calls cleanly!)
			this.recordAuditLog(input, headers, finalResult).catch((err) => {
				this.logger?.error(err, '[API Management] Failed to persist request log');
			});

			return finalResult;
		};

		// 3. IP Filtering (API global + Endpoint override)
		const tIp = performance.now();
		const apiIpCheck = checkIpAllowed(input.ip, api.global_policies?.ip_filter);
		if (!apiIpCheck.allowed) {
			trace.push({
				stage: 'ip_filter',
				status: 'rejected',
				duration_ms: roundMs(performance.now() - tIp),
				message: apiIpCheck.reason,
			});
			return finalize({
				statusCode: 403,
				body: { error: { code: 'APIM_IP_FORBIDDEN', message: apiIpCheck.reason } },
				errorMessage: apiIpCheck.reason,
			});
		}
		const epIpCheck = checkIpAllowed(input.ip, endpoint.ip_filter);
		if (!epIpCheck.allowed) {
			trace.push({
				stage: 'ip_filter',
				status: 'rejected',
				duration_ms: roundMs(performance.now() - tIp),
				message: epIpCheck.reason,
			});
			return finalize({
				statusCode: 403,
				body: { error: { code: 'APIM_IP_FORBIDDEN', message: epIpCheck.reason } },
				errorMessage: epIpCheck.reason,
			});
		}
		trace.push({
			stage: 'ip_filter',
			status: api.global_policies?.ip_filter?.enabled || endpoint.ip_filter?.enabled ? 'ok' : 'skipped',
			duration_ms: roundMs(performance.now() - tIp),
		});

		// 4. Authentication & Subscription Verification
		const tAuth = performance.now();
		const effectiveAuthMode = endpoint.auth_mode ?? api.default_auth_mode;
		let matchedSubscriptionInternal: ApimSubscription | null = null;
		let matchedSubscriptionPublic: PublicApimSubscription | undefined;

		const rawApiKey =
			headers[APIM_HEADERS.API_KEY] ||
			headers[APIM_HEADERS.SUBSCRIPTION_KEY] ||
			(typeof input.query['subscription-key'] === 'string' ? input.query['subscription-key'] : undefined) ||
			(typeof input.query['api_key'] === 'string' ? input.query['api_key'] : undefined);

		const verifySubscriptionKey = async (): Promise<{
			ok: boolean;
			statusCode?: number;
			errorCode?: string;
			message?: string;
			sub?: ApimSubscription;
		}> => {
			if (!rawApiKey) {
				return {
					ok: false,
					statusCode: 401,
					errorCode: 'APIM_API_KEY_REQUIRED',
					message: `Missing API key. Supply via "${APIM_HEADERS.API_KEY}" or "${APIM_HEADERS.SUBSCRIPTION_KEY}" header.`,
				};
			}

			const hash = hashApiKey(rawApiKey);
			const candidate = snapshot.subscriptionsByHash.get(hash);
			if (!candidate || !verifyApiKeyHash(rawApiKey, candidate.key_hash)) {
				return {
					ok: false,
					statusCode: 401,
					errorCode: 'APIM_INVALID_API_KEY',
					message: 'Invalid API subscription key.',
				};
			}

			if (candidate.status !== 'active') {
				return {
					ok: false,
					statusCode: 403,
					errorCode: 'APIM_SUBSCRIPTION_INACTIVE',
					message: `Subscription "${candidate.name}" is ${candidate.status}.`,
				};
			}

			if (candidate.expires_at && Date.parse(candidate.expires_at) <= Date.now()) {
				return {
					ok: false,
					statusCode: 401,
					errorCode: 'APIM_SUBSCRIPTION_EXPIRED',
					message: `Subscription "${candidate.name}" has expired.`,
				};
			}

			if (candidate.api_ids.length > 0 && !candidate.api_ids.includes(api.id)) {
				return {
					ok: false,
					statusCode: 403,
					errorCode: 'APIM_SUBSCRIPTION_SCOPE_DENIED',
					message: `Subscription "${candidate.name}" is not authorized for API "${api.name}".`,
				};
			}

			if (candidate.ip_allowlist.length > 0) {
				const subIp = checkIpAllowed(input.ip, { enabled: true, allowlist: candidate.ip_allowlist });
				if (!subIp.allowed) {
					return {
						ok: false,
						statusCode: 403,
						errorCode: 'APIM_SUBSCRIPTION_IP_DENIED',
						message: subIp.reason,
					};
				}
			}

			if (candidate.monthly_quota !== null && candidate.monthly_quota > 0) {
				const used = await this.repository.countMonthlySubscriptionCalls(candidate.id);
				if (used >= candidate.monthly_quota) {
					return {
						ok: false,
						statusCode: 429,
						errorCode: 'APIM_QUOTA_EXCEEDED',
						message: `Monthly quota (${candidate.monthly_quota} requests) exceeded for subscription "${candidate.name}".`,
					};
				}
			}

			return { ok: true, sub: candidate };
		};

		const hasDirectusUser = Boolean(input.accountability?.user || input.accountability?.admin);

		const verifyDirectusRoles = (): { ok: boolean; statusCode?: number; message?: string } => {
			if (!hasDirectusUser) {
				return { ok: false, statusCode: 401, message: 'Directus authentication token required.' };
			}
			if (input.accountability?.admin) return { ok: true };
			if (endpoint.allowed_roles.length === 0) return { ok: true };

			const userRoles = new Set<string>();
			if (input.accountability?.role) userRoles.add(input.accountability.role);
			for (const r of input.accountability?.roles ?? []) userRoles.add(r);

			const allowed = endpoint.allowed_roles.some((r) => userRoles.has(r));
			if (!allowed) {
				return { ok: false, statusCode: 403, message: 'Directus user role is not permitted for this endpoint.' };
			}
			return { ok: true };
		};

		let authError: { statusCode: number; code: string; message: string } | null = null;

		switch (effectiveAuthMode) {
			case 'none':
				// Still attach subscription metadata if caller voluntarily sent a valid key
				if (rawApiKey) {
					const check = await verifySubscriptionKey();
					if (check.ok && check.sub) {
						matchedSubscriptionInternal = check.sub;
						matchedSubscriptionPublic = toPublicSubscription(check.sub);
					}
				}
				break;

			case 'api_key': {
				const check = await verifySubscriptionKey();
				if (!check.ok) {
					authError = {
						statusCode: check.statusCode ?? 401,
						code: check.errorCode ?? 'APIM_UNAUTHORIZED',
						message: check.message ?? 'Unauthorized',
					};
				} else if (check.sub) {
					matchedSubscriptionInternal = check.sub;
					matchedSubscriptionPublic = toPublicSubscription(check.sub);
				}
				break;
			}

			case 'directus_token': {
				if (!hasDirectusUser) {
					authError = {
						statusCode: 401,
						code: 'APIM_TOKEN_REQUIRED',
						message: 'Valid Directus Bearer token or session cookie is required.',
					};
				}
				break;
			}

			case 'directus_role': {
				const roleCheck = verifyDirectusRoles();
				if (!roleCheck.ok) {
					authError = {
						statusCode: roleCheck.statusCode ?? 403,
						code: roleCheck.statusCode === 401 ? 'APIM_TOKEN_REQUIRED' : 'APIM_ROLE_FORBIDDEN',
						message: roleCheck.message ?? 'Forbidden',
					};
				}
				break;
			}

			case 'api_key_or_token': {
				if (rawApiKey) {
					const check = await verifySubscriptionKey();
					if (check.ok && check.sub) {
						matchedSubscriptionInternal = check.sub;
						matchedSubscriptionPublic = toPublicSubscription(check.sub);
					} else if (!hasDirectusUser) {
						authError = {
							statusCode: check.statusCode ?? 401,
							code: check.errorCode ?? 'APIM_UNAUTHORIZED',
							message: check.message ?? 'Unauthorized',
						};
					}
				} else if (!hasDirectusUser) {
					authError = {
						statusCode: 401,
						code: 'APIM_AUTH_REQUIRED',
						message: 'Supply either a valid API key or a Directus authentication token.',
					};
				}
				break;
			}

			case 'api_key_and_token': {
				const keyCheck = await verifySubscriptionKey();
				if (!keyCheck.ok) {
					authError = {
						statusCode: keyCheck.statusCode ?? 401,
						code: keyCheck.errorCode ?? 'APIM_API_KEY_REQUIRED',
						message: keyCheck.message ?? 'Valid API key required.',
					};
				} else if (!hasDirectusUser) {
					authError = {
						statusCode: 401,
						code: 'APIM_TOKEN_REQUIRED',
						message: 'Directus authentication token is required in addition to the API key.',
					};
				} else if (keyCheck.sub) {
					matchedSubscriptionInternal = keyCheck.sub;
					matchedSubscriptionPublic = toPublicSubscription(keyCheck.sub);
				}
				break;
			}

			case 'hmac_sha256': {
				const hmacCfg = endpoint.hmac_config;
				if (!hmacCfg || !hmacCfg.secret || !hmacCfg.header_name) {
					authError = {
						statusCode: 500,
						code: 'APIM_HMAC_MISCONFIGURED',
						message: 'HMAC authentication is enabled on this endpoint but secret/header is not configured.',
					};
				} else {
					const provided = headers[hmacCfg.header_name.toLowerCase()] ?? '';
					const payloadBytes =
						input.rawBody ??
						(typeof input.body === 'string' ? input.body : JSON.stringify(input.body ?? {}));
					const validSig = verifyHmacSha256(payloadBytes, hmacCfg.secret, provided, hmacCfg.prefix ?? '');
					if (!validSig) {
						authError = {
							statusCode: 401,
							code: 'APIM_INVALID_SIGNATURE',
							message: `Invalid HMAC-SHA256 signature in header "${hmacCfg.header_name}".`,
						};
					}
				}
				break;
			}
		}

		if (authError) {
			trace.push({
				stage: 'auth',
				status: 'rejected',
				duration_ms: roundMs(performance.now() - tAuth),
				message: authError.message,
				details: { mode: effectiveAuthMode, code: authError.code },
			});
			return finalize({
				statusCode: authError.statusCode,
				body: { error: { code: authError.code, message: authError.message } },
				errorMessage: authError.message,
			});
		}

		trace.push({
			stage: 'auth',
			status: effectiveAuthMode === 'none' ? 'skipped' : 'ok',
			duration_ms: roundMs(performance.now() - tAuth),
			message: `Auth mode "${effectiveAuthMode}" passed`,
			details: {
				mode: effectiveAuthMode,
				subscription: matchedSubscriptionPublic?.name ?? null,
				directusUser: input.accountability?.user ?? null,
			},
		});

		// Record subscription usage non-blockingly
		if (matchedSubscriptionInternal) {
			this.repository.recordSubscriptionUsage(matchedSubscriptionInternal.id).catch(() => {});
		}

		// 5. Rate Limiting (subscription override > endpoint > API global)
		const tRate = performance.now();
		const effectiveRateLimit: RateLimitPolicy | null =
			(matchedSubscriptionInternal?.rate_limit_override?.enabled
				? matchedSubscriptionInternal.rate_limit_override
				: null) ??
			(endpoint.rate_limit?.enabled ? endpoint.rate_limit : null) ??
			(api.global_policies?.rate_limit?.enabled ? api.global_policies.rate_limit : null);

		if (effectiveRateLimit) {
			const bucketKey = this.buildRateLimitKey(
				endpoint.id,
				effectiveRateLimit,
				input.ip,
				matchedSubscriptionInternal?.id,
				input.accountability?.user ?? null,
			);
			const rl = this.rateLimiter.check(bucketKey, effectiveRateLimit);

			baseResponseHeaders[APIM_HEADERS.RATE_LIMIT_LIMIT] = String(rl.limit);
			baseResponseHeaders[APIM_HEADERS.RATE_LIMIT_REMAINING] = String(rl.remaining);
			baseResponseHeaders[APIM_HEADERS.RATE_LIMIT_RESET] = String(rl.resetEpochSeconds);

			if (!rl.allowed) {
				baseResponseHeaders['retry-after'] = String(rl.retryAfterSeconds);
				trace.push({
					stage: 'rate_limit',
					status: 'rejected',
					duration_ms: roundMs(performance.now() - tRate),
					message: `Rate limit exceeded (${rl.limit} req / ${effectiveRateLimit.window_seconds}s)`,
				});
				return finalize({
					statusCode: 429,
					body: {
						error: {
							code: 'APIM_RATE_LIMIT_EXCEEDED',
							message: `Rate limit of ${rl.limit} requests per ${effectiveRateLimit.window_seconds}s exceeded. Retry after ${rl.retryAfterSeconds}s.`,
						},
					},
					subscription: matchedSubscriptionPublic,
					errorMessage: 'Rate limit exceeded',
				});
			}

			trace.push({
				stage: 'rate_limit',
				status: 'ok',
				duration_ms: roundMs(performance.now() - tRate),
				message: `Remaining: ${rl.remaining}/${rl.limit}`,
			});
		} else {
			trace.push({ stage: 'rate_limit', status: 'skipped', duration_ms: 0 });
		}

		// 6. Response Cache Lookup (GET endpoints only, skipped during Test Console tracing)
		const tCache = performance.now();
		const cacheEnabled = Boolean(
			endpoint.cache_policy?.enabled && method === 'GET' && !input.traceEnabled,
		);
		let cacheKey: string | null = null;

		if (cacheEnabled && endpoint.cache_policy) {
			cacheKey = this.cache.buildKey({
				endpointId: endpoint.id,
				method,
				path: normalizedPath,
				query: input.query,
				headers,
				subscriptionId: matchedSubscriptionInternal?.id ?? null,
				policy: endpoint.cache_policy,
			});

			const cached = this.cache.get(cacheKey);
			if (cached) {
				trace.push({
					stage: 'cache',
					status: 'hit',
					duration_ms: roundMs(performance.now() - tCache),
					message: 'Served response from APIM cache',
				});
				return finalize({
					statusCode: cached.statusCode,
					headers: {
						...cached.headers,
						[APIM_HEADERS.CACHE_STATUS]: 'HIT',
					},
					body: cached.body,
					contentType: cached.contentType,
					cacheHit: true,
					subscription: matchedSubscriptionPublic,
				});
			}
			baseResponseHeaders[APIM_HEADERS.CACHE_STATUS] = 'MISS';
			trace.push({
				stage: 'cache',
				status: 'ok',
				duration_ms: roundMs(performance.now() - tCache),
				message: 'Cache miss',
			});
		} else {
			trace.push({ stage: 'cache', status: 'skipped', duration_ms: 0 });
		}

		// Strip gateway API key headers from inbound copy passed downstream (just like Azure APIM strips Ocp-Apim-Subscription-Key)
		const sanitizedInboundHeaders = { ...headers };
		delete sanitizedInboundHeaders[APIM_HEADERS.API_KEY];
		delete sanitizedInboundHeaders[APIM_HEADERS.SUBSCRIPTION_KEY];

		const authContext = input.accountability
			? {
					user: input.accountability.user ?? null,
					role: input.accountability.role ?? null,
					roles: input.accountability.roles ?? [],
					admin: Boolean(input.accountability.admin),
				}
			: null;

		const subscriptionContext = matchedSubscriptionPublic
			? {
					id: matchedSubscriptionPublic.id,
					name: matchedSubscriptionPublic.name,
					scopes: matchedSubscriptionPublic.scopes,
				}
			: null;

		const requestMeta = {
			id: requestId,
			method,
			path: normalizedPath,
			ip: input.ip,
		};

		const apiMeta = {
			id: api.id,
			name: api.name,
			slug: api.slug,
			version: api.version,
		};

		const endpointMeta = {
			id: endpoint.id,
			name: endpoint.name,
			method: endpoint.method,
			path: route.fullPath,
		};

		// 7. Inbound Policy Pipeline
		const rawBodyBytes =
			input.rawBody !== undefined
				? typeof input.rawBody === 'string'
					? Buffer.byteLength(input.rawBody, 'utf8')
					: input.rawBody.byteLength
				: undefined;

		const inboundResult = runInboundPolicies({
			globalPolicies: api.global_policies,
			policy: endpoint.inbound_policy ?? {},
			method,
			path: normalizedPath,
			params,
			headers: sanitizedInboundHeaders,
			query: input.query,
			body: input.body,
			rawBodySizeBytes: rawBodyBytes,
			auth: authContext,
			subscription: subscriptionContext,
			requestMeta,
			apiMeta,
			endpointMeta,
			trace,
		});

		if (inboundResult.rejected) {
			return finalize({
				statusCode: inboundResult.statusCode ?? 400,
				body: inboundResult.errorBody,
				subscription: matchedSubscriptionPublic,
				errorMessage: String(
					(inboundResult.errorBody?.['error'] as Record<string, unknown> | undefined)?.['message'] ??
						'Inbound policy rejected request',
				),
			});
		}

		// 8. Backend Execution: Mock Policy OR Directus Flow (Sync or Async)
		let flowOutputBody: unknown;
		let explicitStatusCode: number | undefined;
		let explicitHeaders: Record<string, string> | undefined;
		let explicitContentType = 'application/json';
		let flowDurationMs: number | null = null;

		if (endpoint.mock_policy?.enabled) {
			const tMock = performance.now();
			flowOutputBody = deepClone(endpoint.mock_policy.body);
			explicitStatusCode = endpoint.mock_policy.status_code ?? 200;
			explicitHeaders = endpoint.mock_policy.headers;
			trace.push({
				stage: 'mock',
				status: 'ok',
				duration_ms: roundMs(performance.now() - tMock),
				message: `Returned mock response (status ${explicitStatusCode})`,
			});
		} else if (endpoint.async_mode) {
			const tAsync = performance.now();
			// Fire-and-forget flow execution, return 202 Accepted immediately
			this.flowBridge
				.executeFlow({
					endpoint,
					triggerPayload: inboundResult.triggerPayload,
					request: input,
					inboundHeaders: inboundResult.headers,
					inboundQuery: inboundResult.query,
					inboundBody: inboundResult.body,
				})
				.catch((err) => {
					this.logger?.error(err, `[API Management] Async Flow "${endpoint.flow_id}" failed (req ${requestId})`);
				});

			trace.push({
				stage: 'flow',
				status: 'ok',
				duration_ms: roundMs(performance.now() - tAsync),
				message: `Dispatched Directus Flow "${endpoint.flow_id}" asynchronously`,
			});

			return finalize({
				statusCode: 202,
				body: {
					status: 'accepted',
					request_id: requestId,
					flow_id: endpoint.flow_id,
				},
				subscription: matchedSubscriptionPublic,
			});
		} else {
			try {
				const exec = await this.flowBridge.executeFlow({
					endpoint,
					triggerPayload: inboundResult.triggerPayload,
					request: input,
					inboundHeaders: inboundResult.headers,
					inboundQuery: inboundResult.query,
					inboundBody: inboundResult.body,
				});
				flowOutputBody = exec.body;
				explicitStatusCode = exec.explicitStatusCode;
				explicitHeaders = exec.explicitHeaders;
				if (exec.explicitContentType) explicitContentType = exec.explicitContentType;
				flowDurationMs = exec.durationMs;

				trace.push({
					stage: 'flow',
					status: 'ok',
					duration_ms: exec.durationMs,
					message: `Executed Directus Flow "${endpoint.flow_id}" via ${exec.engine}`,
					details: input.traceEnabled
						? {
								engine: exec.engine,
								explicitStatusCode,
								rawOutputPreview: exec.body,
							}
						: { engine: exec.engine },
				});
			} catch (err: unknown) {
				const errObj = err as Record<string, unknown> | Error;
				const errStatus =
					isPlainObject(errObj) && typeof errObj['status'] === 'number' && errObj['status'] >= 400 && errObj['status'] < 600
						? errObj['status']
						: 500;
				const errMsg =
					err instanceof Error
						? err.message
						: isPlainObject(errObj) && typeof errObj['message'] === 'string'
							? errObj['message']
							: typeof err === 'string'
								? err
								: 'Directus Flow execution failed.';

				trace.push({
					stage: 'flow',
					status: 'error',
					duration_ms: 0,
					message: errMsg,
				});

				return finalize({
					statusCode: errStatus,
					body: {
						error: {
							code:
								isPlainObject(errObj) && typeof errObj['code'] === 'string'
									? errObj['code']
									: 'APIM_FLOW_ERROR',
							message: errMsg,
							request_id: requestId,
						},
					},
					subscription: matchedSubscriptionPublic,
					errorMessage: errMsg,
				});
			}
		}

		// 9. Outbound Policy Pipeline (extract -> status mapping -> filter -> PII mask -> transform/wrap -> headers)
		const outboundResult = runOutboundPolicies({
			globalPolicies: api.global_policies,
			policy: endpoint.outbound_policy ?? {},
			flowResult: flowOutputBody,
			explicitStatusCode,
			explicitHeaders,
			templateContext: {
				params,
				query: inboundResult.query,
				headers: inboundResult.headers,
				body: inboundResult.body,
				auth: authContext,
				subscription: subscriptionContext,
				request: requestMeta,
				api: apiMeta,
				endpoint: endpointMeta,
				flow: {
					result: flowOutputBody,
					duration_ms: flowDurationMs ?? 0,
				},
			},
			trace,
		});

		// Store in response cache on cacheable 2xx responses
		if (cacheEnabled && cacheKey && endpoint.cache_policy && outboundResult.statusCode >= 200 && outboundResult.statusCode < 300) {
			this.cache.set(
				cacheKey,
				{
					statusCode: outboundResult.statusCode,
					headers: outboundResult.headers,
					body: outboundResult.body,
					contentType: explicitContentType,
					endpointId: endpoint.id,
					apiId: api.id,
				},
				endpoint.cache_policy.ttl_seconds,
			);
		}

		return finalize({
			statusCode: outboundResult.statusCode,
			headers: outboundResult.headers,
			body: outboundResult.body,
			contentType: explicitContentType,
			flowDurationMs,
			subscription: matchedSubscriptionPublic,
		});
	}

	private buildRateLimitKey(
		endpointId: string,
		policy: RateLimitPolicy,
		ip: string | null,
		subscriptionId?: string,
		userId?: string | null,
	): string {
		switch (policy.key_by) {
			case 'subscription':
				return `${endpointId}:sub:${subscriptionId ?? ip ?? 'anon'}`;
			case 'user':
				return `${endpointId}:user:${userId ?? ip ?? 'anon'}`;
			case 'global':
				return `${endpointId}:global`;
			case 'ip':
			default:
				return `${endpointId}:ip:${ip ?? 'unknown'}`;
		}
	}

	private async recordAuditLog(
		input: GatewayRequestInput,
		normalizedHeaders: Record<string, string>,
		result: GatewayExecutionResult,
	): Promise<void> {
		const includePayloads = Boolean(result.endpoint?.log_payloads || input.traceEnabled);

		await this.repository.insertLog({
			request_id: result.requestId,
			api_id: result.api?.id ?? null,
			endpoint_id: result.endpoint?.id ?? null,
			subscription_id: result.subscription?.id ?? null,
			flow_id: result.endpoint?.flow_id ?? null,
			method: input.method.toUpperCase(),
			path: input.path,
			status_code: result.statusCode,
			duration_ms: result.durationMs,
			flow_duration_ms: result.flowDurationMs,
			client_ip: input.ip,
			user_id: input.accountability?.user ?? null,
			cache_hit: result.cacheHit,
			error_message: result.errorMessage ?? null,
			request_summary: includePayloads
				? {
						headers: redactHeadersForLog(normalizedHeaders),
						query: input.query,
						body: truncatePayload(input.body),
					}
				: null,
			response_summary: includePayloads
				? {
						headers: result.headers,
						body: truncatePayload(result.body),
					}
				: null,
			trace: result.trace.length > 0 ? result.trace : null,
		});
	}
}

function truncatePayload(payload: unknown, maxChars = 16_000): unknown {
	if (payload === undefined || payload === null) return null;
	try {
		const serialized = JSON.stringify(payload);
		if (serialized.length <= maxChars) return payload;
		return {
			_truncated: true,
			_original_length: serialized.length,
			preview: serialized.slice(0, maxChars),
		};
	} catch {
		return { _unserializable: true };
	}
}

function roundMs(ms: number): number {
	return Math.round(ms * 100) / 100;
}

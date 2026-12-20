import crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { APIM_HEADERS, APIM_RESPONSE_MARKER } from '../src/shared/constants.js';
import { generateApiKey } from '../src/shared/crypto-utils.js';
import { DirectusFlowBridge, type DirectusFlowManagerLike } from '../src/shared/flow-bridge.js';
import { ApimGatewayEngine } from '../src/shared/gateway-engine.js';
import type { ApimRepository } from '../src/shared/repository.js';
import type { ApimApi, ApimEndpoint, ApimSubscription } from '../src/shared/types.js';

function createHarness(opts: {
	apis: ApimApi[];
	endpoints: ApimEndpoint[];
	subscriptions?: ApimSubscription[];
	flowManager?: DirectusFlowManagerLike;
}) {
	const logs: unknown[] = [];
	const usageCalls: string[] = [];

	const fakeRepo = {
		recordSubscriptionUsage: vi.fn(async (id: string) => {
			usageCalls.push(id);
		}),
		countMonthlySubscriptionCalls: vi.fn(async () => 0),
		insertLog: vi.fn(async (entry: unknown) => {
			logs.push(entry);
		}),
	} as unknown as ApimRepository;

	const fakeDb = {
		schema: {
			hasTable: vi.fn(async () => false),
		},
	} as any;

	const flowBridge = new DirectusFlowBridge({
		database: fakeDb,
		getSchema: async () => ({}),
		env: {},
		internalTriggerToken: 'internal-secret',
		flowManagerOverride: opts.flowManager ?? null,
	});

	const snapshot = ApimGatewayEngine.buildSnapshot(opts.apis, opts.endpoints, opts.subscriptions ?? []);

	const engine = new ApimGatewayEngine(fakeRepo, flowBridge, async () => snapshot, 'https://api.example.com');
	return { engine, logs, usageCalls, fakeRepo };
}

function baseApi(overrides: Partial<ApimApi> = {}): ApimApi {
	return {
		id: 'api-orders',
		name: 'Orders API',
		slug: 'orders',
		description: 'Orders management facade',
		version: '1.0.0',
		base_path: '/api/v1/orders',
		status: 'active',
		default_auth_mode: 'api_key',
		expose_openapi: true,
		global_policies: {
			cors: { enabled: true, allow_origins: ['https://app.example.com'] },
			outbound_strip_fields: ['**.secret_token'],
		},
		date_created: '2026-01-01T00:00:00Z',
		date_updated: '2026-01-01T00:00:00Z',
		...overrides,
	};
}

function baseEndpoint(overrides: Partial<ApimEndpoint> = {}): ApimEndpoint {
	return {
		id: 'ep-create-order',
		api_id: 'api-orders',
		name: 'Create Order',
		description: 'Creates an order via Directus Flow',
		method: 'POST',
		path: '/:tenant',
		status: 'active',
		flow_id: 'flow-create-order',
		flow_trigger_type: 'operation',
		protect_direct_trigger: true,
		accountability_mode: 'inherit',
		accountability_role: null,
		auth_mode: null,
		allowed_roles: [],
		hmac_config: null,
		rate_limit: null,
		ip_filter: null,
		cors: null,
		inbound_policy: {},
		outbound_policy: {},
		cache_policy: null,
		mock_policy: null,
		timeout_ms: 5000,
		async_mode: false,
		log_payloads: true,
		date_created: '2026-01-01T00:00:00Z',
		date_updated: '2026-01-01T00:00:00Z',
		...overrides,
	};
}

describe('ApimGatewayEngine integration', () => {
	it('enforces API key auth, strips key before Flow, filters input & output, and honors apim-response envelope', async () => {
		const { rawKey, keyPrefix, keyHash } = generateApiKey();

		const sub: ApimSubscription = {
			id: 'sub-partner',
			name: 'Partner Portal',
			description: null,
			key_prefix: keyPrefix,
			key_hash: keyHash,
			status: 'active',
			api_ids: ['api-orders'],
			scopes: ['orders:write'],
			rate_limit_override: null,
			monthly_quota: null,
			ip_allowlist: [],
			expires_at: null,
			last_used_at: null,
			usage_count: 0,
			date_created: '2026-01-01T00:00:00Z',
			date_updated: '2026-01-01T00:00:00Z',
		};

		const capturedCalls: Array<{ id: string; data: any; ctx: any }> = [];
		const flowManager: DirectusFlowManagerLike = {
			runOperationFlow: vi.fn(async (id, data, ctx) => {
				capturedCalls.push({ id, data, ctx });
				return {
					[APIM_RESPONSE_MARKER]: true,
					status_code: 201,
					headers: { Location: '/api/v1/orders/ord-999' },
					body: {
						id: 'ord-999',
						tenant: data.params.tenant,
						customer_email: data.body.email,
						secret_token: 'do-not-leak',
						internal_cost: 42,
					},
				};
			}),
			runWebhookFlow: vi.fn(),
		};

		const endpoint = baseEndpoint({
			inbound_policy: {
				validation: {
					enabled: true,
					status_code: 422,
					body_schema: {
						email: { type: 'string', required: true, format: 'email' },
						total: { type: 'number', required: true, min: 1 },
					},
				},
				body_filter: {
					mode: 'denylist',
					fields: ['is_admin'],
				},
			},
			outbound_policy: {
				body_filter: {
					mode: 'denylist',
					fields: ['internal_cost'],
				},
				mask_fields: [{ path: 'customer_email', style: 'email' }],
			},
		});

		const { engine } = createHarness({
			apis: [baseApi()],
			endpoints: [endpoint],
			subscriptions: [sub],
			flowManager,
		});

		// 1. Missing API key -> 401
		const unauth = await engine.handleRequest({
			method: 'POST',
			path: '/api/v1/orders/acme',
			headers: { 'content-type': 'application/json' },
			query: {},
			body: { email: 'jane@acme.io', total: 99 },
			ip: '127.0.0.1',
		});
		expect(unauth.statusCode).toBe(401);
		expect(capturedCalls).toHaveLength(0);

		// 2. Valid Azure-style Ocp-Apim-Subscription-Key -> 201 with filtered/masked response
		const res = await engine.handleRequest({
			method: 'POST',
			path: '/api/v1/orders/acme',
			headers: {
				'content-type': 'application/json',
				[APIM_HEADERS.SUBSCRIPTION_KEY]: rawKey,
				origin: 'https://app.example.com',
			},
			query: {},
			body: { email: 'jane@acme.io', total: 99, is_admin: true },
			ip: '127.0.0.1',
			traceEnabled: true,
		});

		expect(res.matched).toBe(true);
		expect(res.statusCode).toBe(201);
		expect(res.headers['location']).toBe('/api/v1/orders/ord-999');
		expect(res.headers['access-control-allow-origin']).toBe('https://app.example.com');

		// Verify subscription key header was stripped before passing into Directus Flow
		expect(capturedCalls).toHaveLength(1);
		expect(capturedCalls[0]!.data.headers[APIM_HEADERS.SUBSCRIPTION_KEY]).toBeUndefined();
		expect(capturedCalls[0]!.data.body).toEqual({ email: 'jane@acme.io', total: 99 });

		// Verify outbound denylist + global strip + PII email masking
		expect(res.body).toEqual({
			id: 'ord-999',
			tenant: 'acme',
			customer_email: 'ja***@acme.io',
		});
		expect(res.trace.some((s) => s.stage === 'flow' && s.status === 'ok')).toBe(true);
	});

	it('enforces sliding-window rate limits with 429 and Retry-After headers', async () => {
		const flowManager: DirectusFlowManagerLike = {
			runOperationFlow: vi.fn(async () => ({ ok: true })),
			runWebhookFlow: vi.fn(),
		};

		const { engine } = createHarness({
			apis: [baseApi({ default_auth_mode: 'none' })],
			endpoints: [
				baseEndpoint({
					method: 'GET',
					path: '/ping',
					rate_limit: { enabled: true, requests: 2, window_seconds: 60, key_by: 'ip' },
				}),
			],
			flowManager,
		});

		const r1 = await engine.handleRequest({ method: 'GET', path: '/api/v1/orders/ping', headers: {}, query: {}, body: null, ip: '10.0.0.5' });
		const r2 = await engine.handleRequest({ method: 'GET', path: '/api/v1/orders/ping', headers: {}, query: {}, body: null, ip: '10.0.0.5' });
		const r3 = await engine.handleRequest({ method: 'GET', path: '/api/v1/orders/ping', headers: {}, query: {}, body: null, ip: '10.0.0.5' });

		expect(r1.statusCode).toBe(200);
		expect(r1.headers[APIM_HEADERS.RATE_LIMIT_REMAINING]).toBe('1');
		expect(r2.statusCode).toBe(200);
		expect(r2.headers[APIM_HEADERS.RATE_LIMIT_REMAINING]).toBe('0');
		expect(r3.statusCode).toBe(429);
		expect(Number(r3.headers['retry-after'])).toBeGreaterThanOrEqual(1);
	});

	it('caches GET responses and serves HIT without re-running Directus Flow', async () => {
		const runOperationFlow = vi.fn(async () => ({ version: Math.random() }));
		const { engine } = createHarness({
			apis: [baseApi({ default_auth_mode: 'none' })],
			endpoints: [
				baseEndpoint({
					method: 'GET',
					path: '/catalog',
					cache_policy: { enabled: true, ttl_seconds: 120, vary_by_query: true },
				}),
			],
			flowManager: { runOperationFlow, runWebhookFlow: vi.fn() },
		});

		const first = await engine.handleRequest({
			method: 'GET',
			path: '/api/v1/orders/catalog',
			headers: {},
			query: { page: '1' },
			body: null,
			ip: '127.0.0.1',
		});
		const second = await engine.handleRequest({
			method: 'GET',
			path: '/api/v1/orders/catalog',
			headers: {},
			query: { page: '1' },
			body: null,
			ip: '127.0.0.1',
		});

		expect(first.headers[APIM_HEADERS.CACHE_STATUS]).toBe('MISS');
		expect(second.headers[APIM_HEADERS.CACHE_STATUS]).toBe('HIT');
		expect(second.cacheHit).toBe(true);
		expect(second.body).toEqual(first.body);
		expect(runOperationFlow).toHaveBeenCalledTimes(1);
	});

	it('verifies HMAC-SHA256 webhook signatures', async () => {
		const secret = 'super-webhook-secret';
		const rawBody = Buffer.from(JSON.stringify({ event: 'invoice.paid' }), 'utf8');
		const validSig = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

		const { engine } = createHarness({
			apis: [baseApi({ default_auth_mode: 'none' })],
			endpoints: [
				baseEndpoint({
					method: 'POST',
					path: '/webhook',
					auth_mode: 'hmac_sha256',
					hmac_config: { header_name: 'x-signature-256', secret, prefix: 'sha256=' },
					mock_policy: { enabled: true, status_code: 200, body: { received: true } },
				}),
			],
		});

		const bad = await engine.handleRequest({
			method: 'POST',
			path: '/api/v1/orders/webhook',
			headers: { 'x-signature-256': 'sha256=deadbeef' },
			query: {},
			body: { event: 'invoice.paid' },
			rawBody,
			ip: '127.0.0.1',
		});
		expect(bad.statusCode).toBe(401);

		const good = await engine.handleRequest({
			method: 'POST',
			path: '/api/v1/orders/webhook',
			headers: { 'x-signature-256': validSig },
			query: {},
			body: { event: 'invoice.paid' },
			rawBody,
			ip: '127.0.0.1',
		});
		expect(good.statusCode).toBe(200);
		expect(good.body).toEqual({ received: true });
	});

	it('serves public OpenAPI 3.1 spec at <base_path>/openapi.json and handles OPTIONS preflight', async () => {
		const { engine } = createHarness({
			apis: [baseApi()],
			endpoints: [
				baseEndpoint({
					method: 'POST',
					path: '/:tenant',
					inbound_policy: {
						validation: {
							enabled: true,
							body_schema: { sku: { type: 'string', required: true } },
						},
					},
				}),
			],
		});

		const specRes = await engine.handleRequest({
			method: 'GET',
			path: '/api/v1/orders/openapi.json',
			headers: {},
			query: {},
			body: null,
			ip: '127.0.0.1',
		});
		expect(specRes.statusCode).toBe(200);
		const spec = specRes.body as Record<string, any>;
		expect(spec.openapi).toBe('3.1.0');
		expect(spec.paths['/api/v1/orders/{tenant}'].post).toBeDefined();

		const preflight = await engine.handleRequest({
			method: 'OPTIONS',
			path: '/api/v1/orders/acme',
			headers: { origin: 'https://app.example.com' },
			query: {},
			body: null,
			ip: '127.0.0.1',
		});
		expect(preflight.statusCode).toBe(204);
		expect(preflight.headers['access-control-allow-origin']).toBe('https://app.example.com');
	});
});

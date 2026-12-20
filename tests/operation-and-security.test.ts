import { describe, expect, it, vi } from 'vitest';
import apimResponseOp from '../src/apim-response/api.js';
import { APIM_HEADERS, APIM_RESPONSE_MARKER } from '../src/shared/constants.js';
import { generateApiKey } from '../src/shared/crypto-utils.js';
import { DirectusFlowBridge, type DirectusFlowManagerLike } from '../src/shared/flow-bridge.js';
import { ApimGatewayEngine } from '../src/shared/gateway-engine.js';
import type { ApimRepository } from '../src/shared/repository.js';
import type { ApimApi, ApimEndpoint, ApimSubscription } from '../src/shared/types.js';

function makeApi(overrides: Partial<ApimApi> = {}): ApimApi {
	return {
		id: 'api-sec',
		name: 'Security API',
		slug: 'security-api',
		description: null,
		version: '2.0.0',
		base_path: '/api/v2/sec',
		status: 'active',
		default_auth_mode: 'none',
		expose_openapi: true,
		global_policies: {},
		date_created: '2026-01-01T00:00:00Z',
		date_updated: '2026-01-01T00:00:00Z',
		...overrides,
	};
}

function makeEndpoint(overrides: Partial<ApimEndpoint> = {}): ApimEndpoint {
	return {
		id: 'ep-sec',
		api_id: 'api-sec',
		name: 'Secure Route',
		description: null,
		method: 'POST',
		path: '/run',
		status: 'active',
		flow_id: '11111111-1111-4111-8111-111111111111',
		flow_trigger_type: 'webhook',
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
		log_payloads: false,
		date_created: '2026-01-01T00:00:00Z',
		date_updated: '2026-01-01T00:00:00Z',
		...overrides,
	};
}

describe('apim-response Flow operation', () => {
	it('produces a valid APIM response envelope from stringified JSON options', () => {
		const res = apimResponseOp.handler(
			{
				status_code: '201',
				content_type: 'application/json',
				headers: '{"X-Correlation-Id": "abc-123"}',
				body: '{"created": true, "id": 7}',
			},
			{} as any,
		) as Record<string, unknown>;

		expect(res[APIM_RESPONSE_MARKER]).toBe(true);
		expect(res['status_code']).toBe(201);
		expect(res['content_type']).toBe('application/json');
		expect(res['headers']).toEqual({ 'X-Correlation-Id': 'abc-123' });
		expect(res['body']).toEqual({ created: true, id: 7 });
	});

	it('falls back to status 200 on out-of-range status codes', () => {
		const res = apimResponseOp.handler(
			{
				status_code: 999,
				body: { ok: true },
			},
			{} as any,
		) as Record<string, unknown>;

		expect(res['status_code']).toBe(200);
	});
});

describe('gateway security, webhook flows, roles, IP filters, quotas, and async mode', () => {
	it('invokes webhook-triggered flows via FlowManager.runWebhookFlow and populates protectedFlowIds', async () => {
		const runWebhookFlow = vi.fn(async (_key: string, data: any) => ({
			result: { echoed: data.body.hello },
			cacheEnabled: false,
		}));

		const flowManager: DirectusFlowManagerLike = {
			runOperationFlow: vi.fn(),
			runWebhookFlow,
		};

		const ep = makeEndpoint({ flow_trigger_type: 'webhook', protect_direct_trigger: true });
		const snapshot = ApimGatewayEngine.buildSnapshot([makeApi()], [ep], []);
		expect(snapshot.protectedFlowIds.has(ep.flow_id!)).toBe(true);

		const repo = {
			recordSubscriptionUsage: vi.fn(async () => {}),
			countMonthlySubscriptionCalls: vi.fn(async () => 0),
			insertLog: vi.fn(async () => {}),
		} as unknown as ApimRepository;

		const bridge = new DirectusFlowBridge({
			database: { schema: { hasTable: vi.fn(async () => false) } } as any,
			getSchema: async () => ({}),
			env: {},
			internalTriggerToken: 'tok',
			flowManagerOverride: flowManager,
		});

		const engine = new ApimGatewayEngine(repo, bridge, async () => snapshot);
		const res = await engine.handleRequest({
			method: 'POST',
			path: '/api/v2/sec/run',
			headers: {},
			query: {},
			body: { hello: 'world' },
			ip: '127.0.0.1',
		});

		expect(res.statusCode).toBe(200);
		expect(res.body).toEqual({ echoed: 'world' });
		expect(runWebhookFlow).toHaveBeenCalledWith(
			`POST-${ep.flow_id}`,
			expect.objectContaining({ body: { hello: 'world' } }),
			expect.any(Object),
		);
	});

	it('enforces Directus roles, IP filters, conditional reject rules, and 405 Method Not Allowed', async () => {
		const ep = makeEndpoint({
			auth_mode: 'directus_role',
			allowed_roles: ['role-editor'],
			ip_filter: { enabled: true, allowlist: ['10.0.*'], denylist: ['10.0.0.99'] },
			inbound_policy: {
				reject_rules: [
					{
						name: 'block-legacy-client',
						source: 'headers',
						path: 'x-client',
						operator: 'eq',
						value: 'legacy',
						status_code: 410,
						message: 'Legacy client unsupported.',
					},
				],
			},
			mock_policy: { enabled: true, status_code: 200, body: { ok: true } },
		});

		const snapshot = ApimGatewayEngine.buildSnapshot([makeApi()], [ep], []);
		const repo = {
			recordSubscriptionUsage: vi.fn(async () => {}),
			countMonthlySubscriptionCalls: vi.fn(async () => 0),
			insertLog: vi.fn(async () => {}),
		} as unknown as ApimRepository;
		const bridge = new DirectusFlowBridge({
			database: { schema: { hasTable: vi.fn(async () => false) } } as any,
			getSchema: async () => ({}),
			env: {},
			internalTriggerToken: 'tok',
			flowManagerOverride: null,
		});
		const engine = new ApimGatewayEngine(repo, bridge, async () => snapshot);

		// Wrong HTTP method -> 405
		const m405 = await engine.handleRequest({
			method: 'GET',
			path: '/api/v2/sec/run',
			headers: {},
			query: {},
			body: null,
			ip: '10.0.0.1',
		});
		expect(m405.statusCode).toBe(405);

		// Denied IP -> 403
		const ipDenied = await engine.handleRequest({
			method: 'POST',
			path: '/api/v2/sec/run',
			headers: {},
			query: {},
			body: {},
			ip: '10.0.0.99',
			accountability: { user: 'u1', role: 'role-editor', admin: false },
		});
		expect(ipDenied.statusCode).toBe(403);

		// Wrong role -> 403
		const roleDenied = await engine.handleRequest({
			method: 'POST',
			path: '/api/v2/sec/run',
			headers: {},
			query: {},
			body: {},
			ip: '10.0.0.5',
			accountability: { user: 'u1', role: 'role-viewer', admin: false },
		});
		expect(roleDenied.statusCode).toBe(403);

		// Conditional reject rule -> 410
		const condRejected = await engine.handleRequest({
			method: 'POST',
			path: '/api/v2/sec/run',
			headers: { 'x-client': 'legacy' },
			query: {},
			body: {},
			ip: '10.0.0.5',
			accountability: { user: 'u1', role: 'role-editor', admin: false },
		});
		expect(condRejected.statusCode).toBe(410);

		// Valid IP + Role + Headers -> 200
		const ok = await engine.handleRequest({
			method: 'POST',
			path: '/api/v2/sec/run',
			headers: { 'x-client': 'v2' },
			query: {},
			body: {},
			ip: '10.0.0.5',
			accountability: { user: 'u1', role: 'role-editor', admin: false },
		});
		expect(ok.statusCode).toBe(200);
	});

	it('enforces monthly subscription quotas and supports async 202 Accepted dispatch', async () => {
		const { rawKey, keyPrefix, keyHash } = generateApiKey();
		const sub: ApimSubscription = {
			id: 'sub-q',
			name: 'Quota Sub',
			description: null,
			key_prefix: keyPrefix,
			key_hash: keyHash,
			status: 'active',
			api_ids: [],
			scopes: [],
			rate_limit_override: null,
			monthly_quota: 5,
			ip_allowlist: [],
			expires_at: null,
			last_used_at: null,
			usage_count: 5,
			date_created: '2026-01-01T00:00:00Z',
			date_updated: '2026-01-01T00:00:00Z',
		};

		const ep = makeEndpoint({
			auth_mode: 'api_key',
			async_mode: true,
			flow_trigger_type: 'operation',
		});

		const snapshot = ApimGatewayEngine.buildSnapshot([makeApi()], [ep], [sub]);
		const countMock = vi.fn(async () => 5);
		const repo = {
			recordSubscriptionUsage: vi.fn(async () => {}),
			countMonthlySubscriptionCalls: countMock,
			insertLog: vi.fn(async () => {}),
		} as unknown as ApimRepository;

		const runOperationFlow = vi.fn(async () => ({ done: true }));
		const bridge = new DirectusFlowBridge({
			database: { schema: { hasTable: vi.fn(async () => false) } } as any,
			getSchema: async () => ({}),
			env: {},
			internalTriggerToken: 'tok',
			flowManagerOverride: { runOperationFlow, runWebhookFlow: vi.fn() },
		});
		const engine = new ApimGatewayEngine(repo, bridge, async () => snapshot);

		// Quota exceeded -> 429
		const overQuota = await engine.handleRequest({
			method: 'POST',
			path: '/api/v2/sec/run',
			headers: { [APIM_HEADERS.API_KEY]: rawKey },
			query: {},
			body: {},
			ip: '127.0.0.1',
		});
		expect(overQuota.statusCode).toBe(429);

		// Under quota -> 202 Accepted
		countMock.mockResolvedValueOnce(2);
		const accepted = await engine.handleRequest({
			method: 'POST',
			path: '/api/v2/sec/run',
			headers: { [APIM_HEADERS.API_KEY]: rawKey },
			query: {},
			body: { job: 'export' },
			ip: '127.0.0.1',
		});
		expect(accepted.statusCode).toBe(202);
		expect((accepted.body as Record<string, unknown>)['status']).toBe('accepted');
	});
});

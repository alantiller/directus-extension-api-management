import { describe, expect, it } from 'vitest';
import { applyFieldFilter, runInboundPolicies, runOutboundPolicies } from '../src/shared/policy-engine.js';
import type { TraceStep } from '../src/shared/types.js';

describe('policy-engine', () => {
	it('filters input payloads safely via allowlist and denylist without prototype pollution', () => {
		const input = {
			customer: { name: 'Ada', email: 'ada@example.com', password: 'secret' },
			items: [
				{ sku: 'A1', qty: 2, internal_cost: 5 },
				{ sku: 'B2', qty: 1, internal_cost: 9 },
			],
			is_admin: true,
		};

		const allowed = applyFieldFilter(input, {
			mode: 'allowlist',
			fields: ['customer.name', 'items[].sku', 'items[].qty', '__proto__.polluted'],
		});

		expect(allowed).toEqual({
			customer: { name: 'Ada' },
			items: [
				{ sku: 'A1', qty: 2 },
				{ sku: 'B2', qty: 1 },
			],
		});
		expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();

		const denied = applyFieldFilter(input, {
			mode: 'denylist',
			fields: ['is_admin', '**.password', 'items[].internal_cost'],
		});

		expect(denied).toEqual({
			customer: { name: 'Ada', email: 'ada@example.com' },
			items: [
				{ sku: 'A1', qty: 2 },
				{ sku: 'B2', qty: 1 },
			],
		});
	});

	it('validates inbound schema, strips unknown fields, renames/injects fields, and builds custom $trigger', () => {
		const trace: TraceStep[] = [];
		const result = runInboundPolicies({
			policy: {
				validation: {
					enabled: true,
					status_code: 422,
					required_headers: ['x-tenant-id'],
					strip_unknown_body_fields: true,
					body_schema: {
						email: { type: 'string', required: true, format: 'email' },
						amount: { type: 'number', required: true, min: 1 },
					},
				},
				rename_body_fields: { email: 'customer_email' },
				inject_body_fields: {
					order_id: '{{params.id}}',
					tenant: '{{headers.x-tenant-id}}',
					actor: '{{auth.user}}',
				},
			},
			method: 'POST',
			path: '/api/v1/orders/ord-9',
			params: { id: 'ord-9' },
			headers: { 'x-tenant-id': 'acme', 'content-type': 'application/json' },
			query: { dryRun: 'false' },
			body: { email: 'buyer@example.com', amount: 49.5, sneaky_flag: true },
			auth: { user: 'user-77', admin: false },
			subscription: { id: 'sub-1', name: 'WebApp' },
			requestMeta: { id: 'req-1', ip: '127.0.0.1' },
			apiMeta: { id: 'api-1', name: 'Orders' },
			endpointMeta: { id: 'ep-1', name: 'Create Order' },
			trace,
		});

		expect(result.rejected).toBe(false);
		expect(result.body).toEqual({
			customer_email: 'buyer@example.com',
			amount: 49.5,
			order_id: 'ord-9',
			tenant: 'acme',
			actor: 'user-77',
		});
		expect(trace.find((s) => s.stage === 'inbound_validation')?.status).toBe('ok');
	});

	it('rejects invalid inbound payloads with detailed validation issues', () => {
		const trace: TraceStep[] = [];
		const result = runInboundPolicies({
			policy: {
				validation: {
					enabled: true,
					status_code: 422,
					body_schema: {
						email: { type: 'string', required: true, format: 'email' },
						quantity: { type: 'integer', required: true, min: 1, max: 10 },
					},
				},
			},
			method: 'POST',
			path: '/api/v1/orders',
			params: {},
			headers: {},
			query: {},
			body: { email: 'not-an-email', quantity: 50 },
			auth: null,
			subscription: null,
			requestMeta: { id: 'req-2' },
			apiMeta: {},
			endpointMeta: {},
			trace,
		});

		expect(result.rejected).toBe(true);
		expect(result.statusCode).toBe(422);
		expect(result.validationIssues?.length).toBe(2);
	});

	it('executes outbound extraction, filtering, PII masking, status mapping, and response wrapping', () => {
		const trace: TraceStep[] = [];
		const out = runOutboundPolicies({
			globalPolicies: {
				outbound_strip_fields: ['**.password_hash'],
				outbound_headers: { set: { 'X-Gateway': 'Directus-APIM' } },
			},
			policy: {
				extract_path: 'records',
				body_filter: {
					mode: 'denylist',
					fields: ['internal_notes'],
				},
				mask_fields: [
					{ path: 'email', style: 'email' },
					{ path: 'card_number', style: 'last4' },
				],
				rename_fields: { user_id: 'id' },
				wrap_template: {
					ok: true,
					requestId: '{{request.id}}',
					items: '{{flow.result}}',
				},
				headers: {
					set: { 'Cache-Control': 'no-store' },
				},
			},
			flowResult: {
				records: [
					{
						user_id: 'u-1',
						email: 'alice@example.com',
						card_number: '4111111111114242',
						password_hash: 'bcrypt$secret',
						internal_notes: 'VIP internal',
					},
				],
			},
			templateContext: {
				request: { id: 'req-99' },
			},
			trace,
		});

		expect(out.statusCode).toBe(200);
		expect(out.headers['x-gateway']).toBe('Directus-APIM');
		expect(out.headers['cache-control']).toBe('no-store');
		expect(out.body).toEqual({
			ok: true,
			requestId: 'req-99',
			items: [
				{
					id: 'u-1',
					email: 'al***@example.com',
					card_number: '************4242',
				},
			],
		});
	});

	it('maps null flow result to 404 when null_result_status_code is set', () => {
		const out = runOutboundPolicies({
			policy: {
				null_result_status_code: 404,
			},
			flowResult: null,
			templateContext: {},
			trace: [],
		});
		expect(out.statusCode).toBe(404);
	});
});

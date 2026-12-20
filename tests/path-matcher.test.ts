import { describe, expect, it } from 'vitest';
import {
	compileRouteTable,
	joinPaths,
	matchRoute,
	normalizePath,
	toOpenApiPath,
	validateBasePath,
} from '../src/shared/path-matcher.js';
import type { ApimApi, ApimEndpoint } from '../src/shared/types.js';

function makeApi(overrides: Partial<ApimApi> = {}): ApimApi {
	return {
		id: 'api-1',
		name: 'Orders API',
		slug: 'orders-api',
		description: null,
		version: '1.0.0',
		base_path: '/api/v1/orders',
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
		id: 'ep-1',
		api_id: 'api-1',
		name: 'Default',
		description: null,
		method: 'GET',
		path: '/',
		status: 'active',
		flow_id: 'flow-1',
		flow_trigger_type: 'operation',
		protect_direct_trigger: false,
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
		timeout_ms: 10000,
		async_mode: false,
		log_payloads: false,
		date_created: '2026-01-01T00:00:00Z',
		date_updated: '2026-01-01T00:00:00Z',
		...overrides,
	};
}

describe('path-matcher', () => {
	it('normalizes and joins paths cleanly', () => {
		expect(normalizePath('api//v1/orders/')).toBe('/api/v1/orders');
		expect(normalizePath('/')).toBe('/');
		expect(joinPaths('/api/v1/orders/', '/:id/')).toBe('/api/v1/orders/:id');
		expect(joinPaths('/api/v1/orders', '/')).toBe('/api/v1/orders');
	});

	it('rejects reserved Directus core prefixes and root base path', () => {
		expect(validateBasePath('/').valid).toBe(false);
		expect(validateBasePath('/items/orders').valid).toBe(false);
		expect(validateBasePath('/admin/custom').valid).toBe(false);
		expect(validateBasePath('/flows/custom').valid).toBe(false);
		expect(validateBasePath('/apim-admin/x').valid).toBe(false);
		expect(validateBasePath('/api/v1/orders')).toEqual({ valid: true, normalized: '/api/v1/orders' });
	});

	it('ranks static segments above parameterized segments deterministically', () => {
		const api = makeApi();
		const epParam = makeEndpoint({ id: 'ep-param', path: '/:orderId' });
		const epStatic = makeEndpoint({ id: 'ep-static', path: '/stats' });
		const epNested = makeEndpoint({ id: 'ep-nested', path: '/{orderId}/items/:itemId' });

		const routes = compileRouteTable([api], [epParam, epStatic, epNested]);

		const staticMatch = matchRoute(routes, 'GET', '/api/v1/orders/stats');
		expect(staticMatch.match?.route.endpoint.id).toBe('ep-static');

		const paramMatch = matchRoute(routes, 'GET', '/api/v1/orders/ord-42');
		expect(paramMatch.match?.route.endpoint.id).toBe('ep-param');
		expect(paramMatch.match?.params).toEqual({ orderId: 'ord-42' });

		const nestedMatch = matchRoute(routes, 'GET', '/api/v1/orders/ord-42/items/sku%209');
		expect(nestedMatch.match?.route.endpoint.id).toBe('ep-nested');
		expect(nestedMatch.match?.params).toEqual({ orderId: 'ord-42', itemId: 'sku 9' });
	});

	it('reports allowed methods when path matches a different HTTP method', () => {
		const api = makeApi();
		const routes = compileRouteTable(
			[api],
			[
				makeEndpoint({ id: 'ep-get', method: 'GET', path: '/:id' }),
				makeEndpoint({ id: 'ep-del', method: 'DELETE', path: '/:id' }),
			],
		);

		const res = matchRoute(routes, 'PUT', '/api/v1/orders/123');
		expect(res.match).toBeNull();
		expect(res.pathMatchedOtherMethods.sort()).toEqual(['DELETE', 'GET']);
	});

	it('converts Express params to OpenAPI template syntax', () => {
		expect(toOpenApiPath('/api/v1/orders/:orderId/items/:itemId')).toBe(
			'/api/v1/orders/{orderId}/items/{itemId}',
		);
	});
});

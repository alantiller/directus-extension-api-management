import type { HttpMethod } from './constants.js';
import { RESERVED_DIRECTUS_PREFIXES } from './constants.js';
import type { ApimApi, ApimEndpoint } from './types.js';

export interface CompiledRoute {
	api: ApimApi;
	endpoint: ApimEndpoint;
	fullPath: string;
	method: HttpMethod;
	regex: RegExp;
	paramNames: string[];
	/** Higher score wins: static segments > param segments > wildcard segments */
	specificity: number;
}

export interface RouteMatch {
	route: CompiledRoute;
	params: Record<string, string>;
}

export function normalizePath(rawPath: string): string {
	let cleaned = (rawPath || '/').trim();
	// Strip query string if accidentally included
	const qIdx = cleaned.indexOf('?');
	if (qIdx >= 0) cleaned = cleaned.slice(0, qIdx);

	if (!cleaned.startsWith('/')) {
		cleaned = '/' + cleaned;
	}

	// Collapse duplicate slashes
	cleaned = cleaned.replace(/\/{2,}/g, '/');

	// Strip trailing slash except for root "/"
	if (cleaned.length > 1 && cleaned.endsWith('/')) {
		cleaned = cleaned.slice(0, -1);
	}

	return cleaned;
}

export function joinPaths(basePath: string, endpointPath: string): string {
	const base = normalizePath(basePath);
	const sub = normalizePath(endpointPath);
	if (sub === '/') return base;
	if (base === '/') return sub;
	return normalizePath(`${base}/${sub}`);
}

/**
 * Validates that an API base path won't collide with core Directus routes.
 */
export function validateBasePath(basePath: string): { valid: boolean; normalized: string; error?: string } {
	const normalized = normalizePath(basePath);

	if (normalized === '/') {
		return {
			valid: false,
			normalized,
			error: 'API base path cannot be root "/". Use a prefix such as "/api/v1" or "/v1/orders".',
		};
	}

	const firstSegment = '/' + normalized.split('/').filter(Boolean)[0];
	if (RESERVED_DIRECTUS_PREFIXES.has(firstSegment.toLowerCase())) {
		return {
			valid: false,
			normalized,
			error: `Base path "${normalized}" conflicts with reserved Directus route prefix "${firstSegment}".`,
		};
	}

	if (!/^\/[a-zA-Z0-9._~:/-]+$/.test(normalized)) {
		return {
			valid: false,
			normalized,
			error: `Base path "${normalized}" contains invalid URL path characters.`,
		};
	}

	return { valid: true, normalized };
}

function escapeRegex(str: string): string {
	return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Compiles a path template supporting both Express-style `:param` and OpenAPI-style `{param}`,
 * as well as trailing wildcard `*`.
 */
export function compilePathTemplate(template: string): {
	normalized: string;
	regex: RegExp;
	paramNames: string[];
	specificity: number;
} {
	const normalized = normalizePath(template);
	const segments = normalized.split('/').filter(Boolean);
	const paramNames: string[] = [];
	const regexParts: string[] = [];
	let specificity = 0;

	for (const seg of segments) {
		if (seg === '*') {
			paramNames.push('wildcard');
			regexParts.push('(.*)');
			specificity += 1;
		} else if (seg.startsWith(':') && seg.length > 1) {
			const name = seg.slice(1);
			paramNames.push(name);
			regexParts.push('([^/]+)');
			specificity += 10;
		} else if (seg.startsWith('{') && seg.endsWith('}') && seg.length > 2) {
			const name = seg.slice(1, -1);
			paramNames.push(name);
			regexParts.push('([^/]+)');
			specificity += 10;
		} else {
			regexParts.push(escapeRegex(seg));
			specificity += 100;
		}
	}

	const pattern = regexParts.length === 0 ? '^/$' : `^/${regexParts.join('/')}/?$`;
	return {
		normalized,
		regex: new RegExp(pattern),
		paramNames,
		specificity,
	};
}

export function compileRouteTable(apis: ApimApi[], endpoints: ApimEndpoint[]): CompiledRoute[] {
	const apiMap = new Map<string, ApimApi>();
	for (const api of apis) {
		if (api.status !== 'inactive') {
			apiMap.set(api.id, api);
		}
	}

	const routes: CompiledRoute[] = [];

	for (const endpoint of endpoints) {
		if (endpoint.status !== 'active') continue;
		const api = apiMap.get(endpoint.api_id);
		if (!api) continue;

		const fullPath = joinPaths(api.base_path, endpoint.path);
		const compiled = compilePathTemplate(fullPath);

		routes.push({
			api,
			endpoint,
			fullPath: compiled.normalized,
			method: endpoint.method,
			regex: compiled.regex,
			paramNames: compiled.paramNames,
			specificity: compiled.specificity,
		});
	}

	// Highest specificity first, then longer path first for deterministic resolution
	routes.sort((a, b) => {
		if (b.specificity !== a.specificity) return b.specificity - a.specificity;
		return b.fullPath.length - a.fullPath.length;
	});

	return routes;
}

export function matchRoute(
	routes: CompiledRoute[],
	method: string,
	requestPath: string,
): { match: RouteMatch | null; pathMatchedOtherMethods: HttpMethod[] } {
	const normalizedReqPath = normalizePath(requestPath);
	const upperMethod = method.toUpperCase();
	const otherMethods = new Set<HttpMethod>();

	for (const route of routes) {
		const m = route.regex.exec(normalizedReqPath);
		if (!m) continue;

		if (route.method === upperMethod || (upperMethod === 'HEAD' && route.method === 'GET')) {
			const params: Record<string, string> = {};
			for (let i = 0; i < route.paramNames.length; i++) {
				const name = route.paramNames[i]!;
				const rawVal = m[i + 1] ?? '';
				try {
					params[name] = decodeURIComponent(rawVal);
				} catch {
					params[name] = rawVal;
				}
			}
			return { match: { route, params }, pathMatchedOtherMethods: [] };
		}

		otherMethods.add(route.method);
	}

	return {
		match: null,
		pathMatchedOtherMethods: Array.from(otherMethods),
	};
}

/**
 * Converts Express `:param` segments into OpenAPI `{param}` segments.
 */
export function toOpenApiPath(pathTemplate: string): string {
	const normalized = normalizePath(pathTemplate);
	return (
		'/' +
		normalized
			.split('/')
			.filter(Boolean)
			.map((seg) => (seg.startsWith(':') && seg.length > 1 ? `{${seg.slice(1)}}` : seg))
			.join('/')
	);
}

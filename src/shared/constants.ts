export const APIM_TABLES = {
	APIS: 'apim_apis',
	ENDPOINTS: 'apim_endpoints',
	SUBSCRIPTIONS: 'apim_subscriptions',
	LOGS: 'apim_logs',
} as const;

export const APIM_RESPONSE_MARKER = '__directus_apim_response__';

export const APIM_HEADERS = {
	API_KEY: 'x-api-key',
	SUBSCRIPTION_KEY: 'ocp-apim-subscription-key',
	REQUEST_ID: 'x-apim-request-id',
	API_NAME: 'x-apim-api',
	ENDPOINT_ID: 'x-apim-endpoint',
	CACHE_STATUS: 'x-apim-cache',
	INTERNAL_TRIGGER_TOKEN: 'x-apim-internal-token',
	RATE_LIMIT_LIMIT: 'x-ratelimit-limit',
	RATE_LIMIT_REMAINING: 'x-ratelimit-remaining',
	RATE_LIMIT_RESET: 'x-ratelimit-reset',
} as const;

export const REDACTED_HEADERS = new Set([
	'authorization',
	'cookie',
	'set-cookie',
	'x-api-key',
	'ocp-apim-subscription-key',
	'x-apim-internal-token',
	'proxy-authorization',
]);

export const FORBIDDEN_PATH_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Core Directus 12.7.0 routes that must never be shadowed by custom APIM base paths.
 */
export const RESERVED_DIRECTUS_PREFIXES = new Set([
	'/access',
	'/activity',
	'/admin',
	'/ai',
	'/apim-admin',
	'/assets',
	'/auth',
	'/collections',
	'/comments',
	'/dashboards',
	'/deployments',
	'/extensions',
	'/fields',
	'/files',
	'/flows',
	'/folders',
	'/graphql',
	'/items',
	'/license',
	'/mcp',
	'/mcp-oauth',
	'/metrics',
	'/notifications',
	'/operations',
	'/panels',
	'/permissions',
	'/policies',
	'/presets',
	'/relations',
	'/revisions',
	'/robots.txt',
	'/roles',
	'/schema',
	'/server',
	'/settings',
	'/shares',
	'/translations',
	'/users',
	'/utils',
	'/versions',
]);

export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

import { APIM_HEADERS } from './constants.js';
import { compilePathTemplate, joinPaths, toOpenApiPath } from './path-matcher.js';
import type { ApimApi, ApimEndpoint, AuthMode, SchemaFieldRule } from './types.js';

function ruleToJsonSchema(rule: SchemaFieldRule): Record<string, unknown> {
	const schema: Record<string, unknown> = {};

	if (rule.type && rule.type !== 'any') {
		schema['type'] = rule.nullable ? [rule.type, 'null'] : rule.type;
	}
	if (rule.description) schema['description'] = rule.description;
	if (rule.enum && rule.enum.length > 0) schema['enum'] = rule.enum;
	if (rule.format) schema['format'] = rule.format;
	if (rule.pattern) schema['pattern'] = rule.pattern;
	if (rule.minLength !== undefined) schema['minLength'] = rule.minLength;
	if (rule.maxLength !== undefined) schema['maxLength'] = rule.maxLength;
	if (rule.min !== undefined) {
		if (rule.type === 'array') schema['minItems'] = rule.min;
		else schema['minimum'] = rule.min;
	}
	if (rule.max !== undefined) {
		if (rule.type === 'array') schema['maxItems'] = rule.max;
		else schema['maximum'] = rule.max;
	}

	if (rule.properties) {
		const props: Record<string, unknown> = {};
		const required: string[] = [];
		for (const [k, child] of Object.entries(rule.properties)) {
			props[k] = ruleToJsonSchema(child);
			if (child.required) required.push(k);
		}
		schema['properties'] = props;
		if (required.length > 0) schema['required'] = required;
		if (rule.additionalProperties === false) schema['additionalProperties'] = false;
	}

	if (rule.items) {
		schema['items'] = ruleToJsonSchema(rule.items);
	}

	return schema;
}

function objectRulesToJsonSchema(rules: Record<string, SchemaFieldRule>): Record<string, unknown> {
	const properties: Record<string, unknown> = {};
	const required: string[] = [];
	for (const [k, rule] of Object.entries(rules)) {
		properties[k] = ruleToJsonSchema(rule);
		if (rule.required) required.push(k);
	}
	return {
		type: 'object',
		properties,
		...(required.length > 0 ? { required } : {}),
	};
}

function authModeToSecurity(mode: AuthMode): Array<Record<string, string[]>> {
	switch (mode) {
		case 'none':
			return [];
		case 'api_key':
			return [{ ApiKeyHeader: [] }, { SubscriptionKeyHeader: [] }];
		case 'directus_token':
		case 'directus_role':
			return [{ DirectusBearerAuth: [] }];
		case 'api_key_or_token':
			return [{ ApiKeyHeader: [] }, { SubscriptionKeyHeader: [] }, { DirectusBearerAuth: [] }];
		case 'api_key_and_token':
			return [
				{ ApiKeyHeader: [], DirectusBearerAuth: [] },
				{ SubscriptionKeyHeader: [], DirectusBearerAuth: [] },
			];
		case 'hmac_sha256':
			return [{ HmacSignature: [] }];
	}
}

export function generateOpenApiSpec(input: {
	apis: ApimApi[];
	endpoints: ApimEndpoint[];
	serverUrl?: string;
	title?: string;
	version?: string;
}): Record<string, unknown> {
	const { apis, endpoints, serverUrl = 'http://localhost:8055' } = input;
	const singleApi = apis.length === 1 ? apis[0] : null;
	const apiMap = new Map(apis.map((a) => [a.id, a]));

	const paths: Record<string, Record<string, unknown>> = {};

	for (const endpoint of endpoints) {
		if (endpoint.status !== 'active') continue;
		const api = apiMap.get(endpoint.api_id);
		if (!api || api.status === 'inactive') continue;

		const fullPath = joinPaths(api.base_path, endpoint.path);
		const openApiPath = toOpenApiPath(fullPath);
		const compiled = compilePathTemplate(fullPath);
		const methodLower = endpoint.method.toLowerCase();

		const parameters: Array<Record<string, unknown>> = [];

		// Path parameters
		for (const paramName of compiled.paramNames) {
			parameters.push({
				name: paramName,
				in: 'path',
				required: true,
				schema: { type: 'string' },
			});
		}

		// Query parameters from validation schema & required_query
		const querySchema = endpoint.inbound_policy?.validation?.query_schema ?? {};
		const requiredQuery = new Set(endpoint.inbound_policy?.validation?.required_query ?? []);
		const seenQuery = new Set<string>();

		for (const [qName, rule] of Object.entries(querySchema)) {
			seenQuery.add(qName);
			parameters.push({
				name: qName,
				in: 'query',
				required: Boolean(rule.required || requiredQuery.has(qName)),
				description: rule.description,
				schema: ruleToJsonSchema(rule),
			});
		}

		for (const qName of requiredQuery) {
			if (!seenQuery.has(qName)) {
				parameters.push({
					name: qName,
					in: 'query',
					required: true,
					schema: { type: 'string' },
				});
			}
		}

		// Required headers
		for (const hName of endpoint.inbound_policy?.validation?.required_headers ?? []) {
			parameters.push({
				name: hName,
				in: 'header',
				required: true,
				schema: { type: 'string' },
			});
		}

		const effectiveAuth = endpoint.auth_mode ?? api.default_auth_mode;
		const defaultStatus = String(endpoint.outbound_policy?.default_status_code ?? (endpoint.async_mode ? 202 : 200));

		const responseSchema =
			endpoint.outbound_policy?.response_schema && Object.keys(endpoint.outbound_policy.response_schema).length > 0
				? objectRulesToJsonSchema(endpoint.outbound_policy.response_schema)
				: { type: 'object', additionalProperties: true };

		const operation: Record<string, unknown> = {
			operationId: `${api.slug}_${endpoint.method.toLowerCase()}_${endpoint.id.slice(0, 8)}`,
			summary: endpoint.name,
			description: endpoint.description || undefined,
			tags: [api.name],
			deprecated: api.status === 'deprecated' || undefined,
			security: authModeToSecurity(effectiveAuth),
			...(parameters.length > 0 ? { parameters } : {}),
			responses: {
				[defaultStatus]: {
					description: endpoint.async_mode ? 'Accepted for asynchronous Flow execution' : 'Successful response',
					content: {
						'application/json': {
							schema: responseSchema,
						},
					},
				},
				'400': { description: 'Validation or inbound policy error' },
				...(effectiveAuth !== 'none' ? { '401': { description: 'Unauthorized' }, '403': { description: 'Forbidden' } } : {}),
				'429': { description: 'Rate limit exceeded' },
				'500': { description: 'Flow execution error' },
			},
		};

		if (['POST', 'PUT', 'PATCH'].includes(endpoint.method)) {
			const bodyRules = endpoint.inbound_policy?.validation?.body_schema;
			operation['requestBody'] = {
				required: Boolean(bodyRules && Object.values(bodyRules).some((r) => r.required)),
				content: {
					'application/json': {
						schema:
							bodyRules && Object.keys(bodyRules).length > 0
								? objectRulesToJsonSchema(bodyRules)
								: { type: 'object', additionalProperties: true },
					},
				},
			};
		}

		paths[openApiPath] ??= {};
		paths[openApiPath]![methodLower] = operation;
	}

	return {
		openapi: '3.1.0',
		info: {
			title: input.title ?? (singleApi ? singleApi.name : 'Directus API Management'),
			version: input.version ?? (singleApi ? singleApi.version : '1.0.0'),
			description:
				singleApi?.description ??
				'Auto-generated OpenAPI 3.1 specification from Directus API Management endpoints backed by Directus Flows.',
		},
		servers: [{ url: serverUrl }],
		paths,
		components: {
			securitySchemes: {
				ApiKeyHeader: {
					type: 'apiKey',
					in: 'header',
					name: APIM_HEADERS.API_KEY,
				},
				SubscriptionKeyHeader: {
					type: 'apiKey',
					in: 'header',
					name: APIM_HEADERS.SUBSCRIPTION_KEY,
				},
				DirectusBearerAuth: {
					type: 'http',
					scheme: 'bearer',
					bearerFormat: 'JWT',
				},
				HmacSignature: {
					type: 'apiKey',
					in: 'header',
					name: 'x-signature-256',
					description: 'HMAC-SHA256 request body signature',
				},
			},
		},
	};
}

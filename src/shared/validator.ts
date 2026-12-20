import { FORBIDDEN_PATH_SEGMENTS } from './constants.js';
import { deepClone, isPlainObject } from './object-utils.js';
import type { InputValidationPolicy, SchemaFieldRule } from './types.js';

export interface ValidationIssue {
	location: 'header' | 'query' | 'body' | 'content-type' | 'payload';
	path: string;
	message: string;
}

export interface ValidationResult {
	valid: boolean;
	issues: ValidationIssue[];
	sanitizedBody: unknown;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_DATETIME_RE =
	/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?$/;

function coerceQueryScalar(value: unknown, expectedType?: SchemaFieldRule['type']): unknown {
	if (typeof value !== 'string') return value;
	if (expectedType === 'number' || expectedType === 'integer') {
		if (value.trim() !== '' && Number.isFinite(Number(value))) {
			return Number(value);
		}
	}
	if (expectedType === 'boolean') {
		if (value === 'true' || value === '1') return true;
		if (value === 'false' || value === '0') return false;
	}
	return value;
}

function validateValueAgainstRule(
	value: unknown,
	rule: SchemaFieldRule,
	location: 'query' | 'body',
	path: string,
	issues: ValidationIssue[],
): void {
	if (value === undefined) {
		if (rule.required) {
			issues.push({ location, path, message: `Field "${path}" is required.` });
		}
		return;
	}

	if (value === null) {
		if (rule.nullable) return;
		if (rule.required) {
			issues.push({ location, path, message: `Field "${path}" cannot be null.` });
			return;
		}
		if (rule.type && rule.type !== 'any') {
			issues.push({ location, path, message: `Field "${path}" must be of type ${rule.type}, received null.` });
		}
		return;
	}

	const checkValue = location === 'query' ? coerceQueryScalar(value, rule.type) : value;

	if (rule.type && rule.type !== 'any') {
		const validType =
			(rule.type === 'string' && typeof checkValue === 'string') ||
			(rule.type === 'number' && typeof checkValue === 'number' && Number.isFinite(checkValue)) ||
			(rule.type === 'integer' && typeof checkValue === 'number' && Number.isInteger(checkValue)) ||
			(rule.type === 'boolean' && typeof checkValue === 'boolean') ||
			(rule.type === 'array' && Array.isArray(checkValue)) ||
			(rule.type === 'object' && isPlainObject(checkValue));

		if (!validType) {
			issues.push({
				location,
				path,
				message: `Field "${path}" must be of type "${rule.type}".`,
			});
			return;
		}
	}

	if (Array.isArray(rule.enum) && rule.enum.length > 0) {
		const matchesEnum = rule.enum.some((allowed) => allowed === checkValue);
		if (!matchesEnum) {
			issues.push({
				location,
				path,
				message: `Field "${path}" must be one of: ${rule.enum.map((v) => JSON.stringify(v)).join(', ')}.`,
			});
		}
	}

	if (typeof checkValue === 'string') {
		if (rule.minLength !== undefined && checkValue.length < rule.minLength) {
			issues.push({
				location,
				path,
				message: `Field "${path}" must be at least ${rule.minLength} characters.`,
			});
		}
		if (rule.maxLength !== undefined && checkValue.length > rule.maxLength) {
			issues.push({
				location,
				path,
				message: `Field "${path}" must be at most ${rule.maxLength} characters.`,
			});
		}
		if (rule.pattern) {
			try {
				const re = new RegExp(rule.pattern);
				if (!re.test(checkValue)) {
					issues.push({
						location,
						path,
						message: `Field "${path}" does not match pattern ${rule.pattern}.`,
					});
				}
			} catch {
				// Ignore invalid regex configured by admin rather than crashing the request
			}
		}
		if (rule.format === 'email' && !EMAIL_RE.test(checkValue)) {
			issues.push({ location, path, message: `Field "${path}" must be a valid email address.` });
		}
		if (rule.format === 'uuid' && !UUID_RE.test(checkValue)) {
			issues.push({ location, path, message: `Field "${path}" must be a valid UUID.` });
		}
		if (rule.format === 'uri') {
			try {
				new URL(checkValue);
			} catch {
				issues.push({ location, path, message: `Field "${path}" must be a valid URI.` });
			}
		}
		if (rule.format === 'date-time' && !ISO_DATETIME_RE.test(checkValue)) {
			issues.push({ location, path, message: `Field "${path}" must be a valid ISO date-time.` });
		}
	}

	if (typeof checkValue === 'number') {
		if (rule.min !== undefined && checkValue < rule.min) {
			issues.push({ location, path, message: `Field "${path}" must be >= ${rule.min}.` });
		}
		if (rule.max !== undefined && checkValue > rule.max) {
			issues.push({ location, path, message: `Field "${path}" must be <= ${rule.max}.` });
		}
	}

	if (Array.isArray(checkValue)) {
		if (rule.min !== undefined && checkValue.length < rule.min) {
			issues.push({ location, path, message: `Field "${path}" must contain at least ${rule.min} items.` });
		}
		if (rule.max !== undefined && checkValue.length > rule.max) {
			issues.push({ location, path, message: `Field "${path}" must contain at most ${rule.max} items.` });
		}
		if (rule.items) {
			for (let i = 0; i < checkValue.length; i++) {
				validateValueAgainstRule(checkValue[i], rule.items, location, `${path}[${i}]`, issues);
			}
		}
	}

	if (isPlainObject(checkValue) && rule.properties) {
		validateObjectSchema(checkValue, rule.properties, location, path, issues, rule.additionalProperties === false);
	}
}

function validateObjectSchema(
	obj: Record<string, unknown>,
	schema: Record<string, SchemaFieldRule>,
	location: 'query' | 'body',
	prefix: string,
	issues: ValidationIssue[],
	rejectAdditional: boolean,
): void {
	for (const [key, rule] of Object.entries(schema)) {
		const fieldPath = prefix ? `${prefix}.${key}` : key;
		validateValueAgainstRule(obj[key], rule, location, fieldPath, issues);
	}

	if (rejectAdditional) {
		for (const key of Object.keys(obj)) {
			if (!Object.prototype.hasOwnProperty.call(schema, key)) {
				const fieldPath = prefix ? `${prefix}.${key}` : key;
				issues.push({
					location,
					path: fieldPath,
					message: `Unexpected field "${fieldPath}" is not allowed.`,
				});
			}
		}
	}
}

function stripUnknownFields(
	obj: Record<string, unknown>,
	schema: Record<string, SchemaFieldRule>,
): Record<string, unknown> {
	const cleaned: Record<string, unknown> = {};
	for (const [key, rule] of Object.entries(schema)) {
		if (FORBIDDEN_PATH_SEGMENTS.has(key)) continue;
		if (!Object.prototype.hasOwnProperty.call(obj, key)) continue;
		const val = obj[key];
		if (isPlainObject(val) && rule.properties) {
			cleaned[key] = stripUnknownFields(val, rule.properties);
		} else if (Array.isArray(val) && rule.items?.properties) {
			cleaned[key] = val.map((item) =>
				isPlainObject(item) ? stripUnknownFields(item, rule.items!.properties!) : deepClone(item),
			);
		} else {
			cleaned[key] = deepClone(val);
		}
	}
	return cleaned;
}

export function validateInboundRequest(input: {
	policy?: InputValidationPolicy;
	headers: Record<string, string>;
	query: Record<string, unknown>;
	body: unknown;
	rawBodySizeBytes?: number;
	method: string;
}): ValidationResult {
	const { policy, headers, query, body, rawBodySizeBytes, method } = input;
	if (!policy || !policy.enabled) {
		return { valid: true, issues: [], sanitizedBody: body };
	}

	const issues: ValidationIssue[] = [];

	// 1. Max payload size check
	if (policy.max_body_bytes !== undefined && policy.max_body_bytes > 0) {
		const byteLength =
			rawBodySizeBytes ??
			(body === undefined || body === null
				? 0
				: Buffer.byteLength(typeof body === 'string' ? body : JSON.stringify(body), 'utf8'));
		if (byteLength > policy.max_body_bytes) {
			issues.push({
				location: 'payload',
				path: '$body',
				message: `Request body (${byteLength} bytes) exceeds max limit of ${policy.max_body_bytes} bytes.`,
			});
		}
	}

	// 2. Content-Type validation (only on requests that carry a body or non-GET/HEAD/DELETE)
	if (policy.allowed_content_types && policy.allowed_content_types.length > 0) {
		const hasBody = body !== undefined && body !== null && !(isPlainObject(body) && Object.keys(body).length === 0);
		if (hasBody || ['POST', 'PUT', 'PATCH'].includes(method.toUpperCase())) {
			const ct = (headers['content-type'] ?? '').toLowerCase();
			const matched = policy.allowed_content_types.some((allowed) => ct.includes(allowed.toLowerCase()));
			if (!matched) {
				issues.push({
					location: 'content-type',
					path: 'content-type',
					message: `Unsupported Content-Type "${ct || 'none'}". Allowed: ${policy.allowed_content_types.join(', ')}.`,
				});
			}
		}
	}

	// 3. Required headers
	if (policy.required_headers) {
		for (const headerName of policy.required_headers) {
			const key = headerName.toLowerCase();
			const val = headers[key];
			if (!val || val.trim().length === 0) {
				issues.push({
					location: 'header',
					path: headerName,
					message: `Required header "${headerName}" is missing.`,
				});
			}
		}
	}

	// 4. Required query parameters
	if (policy.required_query) {
		for (const paramName of policy.required_query) {
			const val = query[paramName];
			if (val === undefined || val === null || val === '') {
				issues.push({
					location: 'query',
					path: paramName,
					message: `Required query parameter "${paramName}" is missing.`,
				});
			}
		}
	}

	// 5. Query schema validation
	if (policy.query_schema && Object.keys(policy.query_schema).length > 0) {
		validateObjectSchema(query, policy.query_schema, 'query', '', issues, false);
	}

	// 6. Body schema validation
	let sanitizedBody = body;
	if (policy.body_schema && Object.keys(policy.body_schema).length > 0) {
		if (!isPlainObject(body)) {
			issues.push({
				location: 'body',
				path: '$body',
				message: 'Request body must be a JSON object matching the configured schema.',
			});
		} else {
			validateObjectSchema(body, policy.body_schema, 'body', '', issues, false);
			if (policy.strip_unknown_body_fields) {
				sanitizedBody = stripUnknownFields(body, policy.body_schema);
			}
		}
	}

	return {
		valid: issues.length === 0,
		issues,
		sanitizedBody,
	};
}

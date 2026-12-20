import { hashForMask } from './crypto-utils.js';
import {
	deepClone,
	deleteByPath,
	getByPath,
	hasPath,
	isPlainObject,
	pickByPaths,
	renameFields,
	setByPath,
	transformByPath,
} from './object-utils.js';
import { renderTemplate, type TemplateContext } from './template-engine.js';
import type {
	ApiGlobalPolicies,
	ConditionOperator,
	FieldFilterPolicy,
	HeaderTransformPolicy,
	InboundPolicy,
	MaskStyle,
	OutboundPolicy,
	TraceStep,
} from './types.js';
import { validateInboundRequest, type ValidationIssue } from './validator.js';

export function evaluateCondition(actual: unknown, operator: ConditionOperator, expected: unknown): boolean {
	switch (operator) {
		case 'exists':
			return actual !== undefined && actual !== null && actual !== '';
		case 'not_exists':
			return actual === undefined || actual === null || actual === '';
		case 'eq':
			return actual === expected || String(actual) === String(expected);
		case 'neq':
			return actual !== expected && String(actual) !== String(expected);
		case 'in':
			return Array.isArray(expected) ? expected.some((v) => v === actual || String(v) === String(actual)) : false;
		case 'not_in':
			return Array.isArray(expected) ? !expected.some((v) => v === actual || String(v) === String(actual)) : true;
		case 'contains':
			if (typeof actual === 'string') return actual.includes(String(expected ?? ''));
			if (Array.isArray(actual)) return actual.includes(expected);
			return false;
		case 'starts_with':
			return typeof actual === 'string' && actual.startsWith(String(expected ?? ''));
		case 'ends_with':
			return typeof actual === 'string' && actual.endsWith(String(expected ?? ''));
		case 'regex':
			if (typeof actual !== 'string' || typeof expected !== 'string') return false;
			try {
				return new RegExp(expected).test(actual);
			} catch {
				return false;
			}
		case 'gt':
			return typeof actual === 'number' && typeof expected === 'number' && actual > expected;
		case 'gte':
			return typeof actual === 'number' && typeof expected === 'number' && actual >= expected;
		case 'lt':
			return typeof actual === 'number' && typeof expected === 'number' && actual < expected;
		case 'lte':
			return typeof actual === 'number' && typeof expected === 'number' && actual <= expected;
		default:
			return false;
	}
}

export function applyHeaderPolicy(
	inputHeaders: Record<string, string>,
	policy: HeaderTransformPolicy | undefined,
	templateCtx: TemplateContext,
): Record<string, string> {
	const result: Record<string, string> = {};
	for (const [k, v] of Object.entries(inputHeaders)) {
		result[k.toLowerCase()] = v;
	}

	if (!policy) return result;

	if (policy.allowed_only && policy.allowed_only.length > 0) {
		const allowed = new Set(policy.allowed_only.map((h) => h.toLowerCase()));
		for (const key of Object.keys(result)) {
			if (!allowed.has(key)) delete result[key];
		}
	}

	if (policy.remove && policy.remove.length > 0) {
		for (const h of policy.remove) {
			delete result[h.toLowerCase()];
		}
	}

	if (policy.rename) {
		for (const [from, to] of Object.entries(policy.rename)) {
			const fromKey = from.toLowerCase();
			const toKey = to.toLowerCase();
			if (fromKey !== toKey && Object.prototype.hasOwnProperty.call(result, fromKey)) {
				result[toKey] = result[fromKey]!;
				delete result[fromKey];
			}
		}
	}

	if (policy.set) {
		for (const [k, rawVal] of Object.entries(policy.set)) {
			const rendered = renderTemplate(rawVal, templateCtx);
			result[k.toLowerCase()] = rendered === null || rendered === undefined ? '' : String(rendered);
		}
	}

	return result;
}

export function applyFieldFilter(data: unknown, filterPolicy?: FieldFilterPolicy): unknown {
	if (!filterPolicy || filterPolicy.mode === 'none' || !filterPolicy.fields || filterPolicy.fields.length === 0) {
		return data;
	}

	if (filterPolicy.mode === 'allowlist') {
		return pickByPaths(data, filterPolicy.fields);
	}

	if (filterPolicy.mode === 'denylist') {
		const cloned = deepClone(data);
		for (const pathExpr of filterPolicy.fields) {
			deleteByPath(cloned, pathExpr);
		}
		return cloned;
	}

	return data;
}

export function maskValue(value: unknown, style: MaskStyle): unknown {
	if (value === null || value === undefined) return value;
	const str = String(value);

	switch (style) {
		case 'full':
			return '********';
		case 'hash':
			return hashForMask(str);
		case 'last4':
			if (str.length <= 4) return '****';
			return '*'.repeat(Math.min(str.length - 4, 12)) + str.slice(-4);
		case 'email': {
			const atIdx = str.indexOf('@');
			if (atIdx <= 0) return '****';
			const local = str.slice(0, atIdx);
			const domain = str.slice(atIdx);
			const visible = local.length <= 2 ? local[0] ?? '' : local.slice(0, 2);
			return `${visible}***${domain}`;
		}
		case 'partial':
		default: {
			if (str.length <= 2) return '**';
			if (str.length <= 6) return `${str[0]}***${str[str.length - 1]}`;
			return `${str.slice(0, 2)}${'*'.repeat(Math.min(str.length - 4, 8))}${str.slice(-2)}`;
		}
	}
}

export interface InboundExecutionResult {
	rejected: boolean;
	statusCode?: number;
	errorBody?: Record<string, unknown>;
	headers: Record<string, string>;
	query: Record<string, unknown>;
	body: unknown;
	triggerPayload: unknown;
	validationIssues?: ValidationIssue[];
}

export function runInboundPolicies(input: {
	globalPolicies?: ApiGlobalPolicies;
	policy: InboundPolicy;
	method: string;
	path: string;
	params: Record<string, string>;
	headers: Record<string, string>;
	query: Record<string, unknown>;
	body: unknown;
	rawBodySizeBytes?: number;
	auth: Record<string, unknown> | null;
	subscription: Record<string, unknown> | null;
	requestMeta: Record<string, unknown>;
	apiMeta: Record<string, unknown>;
	endpointMeta: Record<string, unknown>;
	trace: TraceStep[];
}): InboundExecutionResult {
	const {
		globalPolicies,
		policy,
		method,
		path,
		params,
		auth,
		subscription,
		requestMeta,
		apiMeta,
		endpointMeta,
		trace,
	} = input;

	let headers = { ...input.headers };
	let query = deepClone(input.query);
	let body = deepClone(input.body);

	const baseTemplateCtx = (): TemplateContext => ({
		params,
		query,
		headers,
		body,
		auth,
		subscription,
		request: requestMeta,
		api: apiMeta,
		endpoint: endpointMeta,
	});

	// 1. Inbound Header Policies (API global first, then endpoint-specific)
	const tHeaders = performance.now();
	if (globalPolicies?.inbound_headers || policy.headers) {
		headers = applyHeaderPolicy(headers, globalPolicies?.inbound_headers, baseTemplateCtx());
		headers = applyHeaderPolicy(headers, policy.headers, baseTemplateCtx());
		trace.push({
			stage: 'inbound_headers',
			status: 'ok',
			duration_ms: roundMs(performance.now() - tHeaders),
			message: 'Applied inbound header policies',
			details: { headerCount: Object.keys(headers).length },
		});
	} else {
		trace.push({
			stage: 'inbound_headers',
			status: 'skipped',
			duration_ms: 0,
		});
	}

	// 2. Inbound Validation (schema, content-type, required headers/query, max payload size)
	const tVal = performance.now();
	if (policy.validation?.enabled) {
		const validation = validateInboundRequest({
			policy: policy.validation,
			headers,
			query,
			body,
			rawBodySizeBytes: input.rawBodySizeBytes,
			method,
		});

		if (!validation.valid) {
			const statusCode = policy.validation.status_code ?? 400;
			trace.push({
				stage: 'inbound_validation',
				status: 'rejected',
				duration_ms: roundMs(performance.now() - tVal),
				message: `Validation failed with ${validation.issues.length} issue(s)`,
				details: { issues: validation.issues },
			});
			return {
				rejected: true,
				statusCode,
				errorBody: {
					error: {
						code: 'APIM_VALIDATION_ERROR',
						message: 'Request validation failed.',
						issues: validation.issues,
					},
				},
				headers,
				query,
				body,
				triggerPayload: null,
				validationIssues: validation.issues,
			};
		}

		body = validation.sanitizedBody;
		trace.push({
			stage: 'inbound_validation',
			status: 'ok',
			duration_ms: roundMs(performance.now() - tVal),
			message: 'Request passed inbound schema validation',
		});
	} else {
		trace.push({ stage: 'inbound_validation', status: 'skipped', duration_ms: 0 });
	}

	// 3. Inbound Field Filtering (query & body allowlist/denylist)
	const tFilter = performance.now();
	const hasQueryFilter = policy.query_filter && policy.query_filter.mode !== 'none' && policy.query_filter.fields.length > 0;
	const hasBodyFilter = policy.body_filter && policy.body_filter.mode !== 'none' && policy.body_filter.fields.length > 0;

	if (hasQueryFilter || hasBodyFilter) {
		if (hasQueryFilter) {
			const filteredQuery = applyFieldFilter(query, policy.query_filter);
			query = isPlainObject(filteredQuery) ? filteredQuery : {};
		}
		if (hasBodyFilter) {
			body = applyFieldFilter(body, policy.body_filter);
		}
		trace.push({
			stage: 'inbound_filter',
			status: 'ok',
			duration_ms: roundMs(performance.now() - tFilter),
			message: 'Applied inbound field filters',
			details: {
				queryMode: policy.query_filter?.mode ?? 'none',
				bodyMode: policy.body_filter?.mode ?? 'none',
			},
		});
	} else {
		trace.push({ stage: 'inbound_filter', status: 'skipped', duration_ms: 0 });
	}

	// 4. Conditional Reject Rules
	const tReject = performance.now();
	if (policy.reject_rules && policy.reject_rules.length > 0) {
		const sources = {
			body,
			query,
			headers,
			params,
			auth,
			subscription,
		};

		for (const rule of policy.reject_rules) {
			const sourceObj = sources[rule.source];
			const actual = getByPath(sourceObj, rule.path);
			if (evaluateCondition(actual, rule.operator, rule.value)) {
				trace.push({
					stage: 'inbound_reject_rules',
					status: 'rejected',
					duration_ms: roundMs(performance.now() - tReject),
					message: `Matched reject rule "${rule.name || rule.path}"`,
					details: { rule: rule.name ?? rule.path, statusCode: rule.status_code },
				});
				return {
					rejected: true,
					statusCode: rule.status_code || 400,
					errorBody: {
						error: {
							code: rule.error_code || 'APIM_POLICY_REJECTED',
							message: rule.message || 'Request rejected by inbound policy.',
						},
					},
					headers,
					query,
					body,
					triggerPayload: null,
				};
			}
		}

		trace.push({
			stage: 'inbound_reject_rules',
			status: 'ok',
			duration_ms: roundMs(performance.now() - tReject),
			message: `Evaluated ${policy.reject_rules.length} conditional rule(s)`,
		});
	} else {
		trace.push({ stage: 'inbound_reject_rules', status: 'skipped', duration_ms: 0 });
	}

	// 5. Inbound Payload Transformations (rename, inject, custom $trigger template)
	const tTrans = performance.now();
	let transformed = false;

	if (policy.rename_body_fields && Object.keys(policy.rename_body_fields).length > 0) {
		renameFields(body, policy.rename_body_fields);
		transformed = true;
	}

	if (policy.inject_body_fields && Object.keys(policy.inject_body_fields).length > 0) {
		if (!isPlainObject(body)) {
			body = {};
		}
		const ctx = baseTemplateCtx();
		for (const [pathExpr, rawVal] of Object.entries(policy.inject_body_fields)) {
			const rendered = renderTemplate(rawVal, ctx);
			setByPath(body as Record<string, unknown>, pathExpr, rendered);
		}
		transformed = true;
	}

	let triggerPayload: unknown;
	if (policy.trigger_payload_template && Object.keys(policy.trigger_payload_template).length > 0) {
		triggerPayload = renderTemplate(policy.trigger_payload_template, baseTemplateCtx());
		transformed = true;
	} else {
		triggerPayload = {
			method,
			path,
			params,
			query,
			headers,
			body,
			context: {
				requestId: requestMeta['id'],
				ip: requestMeta['ip'],
				api: apiMeta,
				endpoint: endpointMeta,
				subscription,
			},
		};
	}

	trace.push({
		stage: 'inbound_transform',
		status: transformed ? 'ok' : 'skipped',
		duration_ms: roundMs(performance.now() - tTrans),
		message: transformed ? 'Transformed inbound payload for Flow $trigger' : 'Using default structured $trigger envelope',
		details: { triggerPayloadPreview: triggerPayload },
	});

	return {
		rejected: false,
		headers,
		query,
		body,
		triggerPayload,
	};
}

export interface OutboundExecutionResult {
	statusCode: number;
	headers: Record<string, string>;
	body: unknown;
}

export function runOutboundPolicies(input: {
	globalPolicies?: ApiGlobalPolicies;
	policy: OutboundPolicy;
	flowResult: unknown;
	explicitStatusCode?: number;
	explicitHeaders?: Record<string, string>;
	templateContext: TemplateContext;
	trace: TraceStep[];
}): OutboundExecutionResult {
	const { globalPolicies, policy, explicitStatusCode, explicitHeaders, trace } = input;
	let body = deepClone(input.flowResult);

	// 1. Extract nested path (e.g. unwrap "data" or "result")
	const tExtract = performance.now();
	if (policy.extract_path && policy.extract_path.trim().length > 0) {
		if (hasPath(body, policy.extract_path)) {
			body = getByPath(body, policy.extract_path);
		}
		trace.push({
			stage: 'outbound_extract',
			status: 'ok',
			duration_ms: roundMs(performance.now() - tExtract),
			message: `Extracted path "${policy.extract_path}"`,
		});
	} else {
		trace.push({ stage: 'outbound_extract', status: 'skipped', duration_ms: 0 });
	}

	// 2. Determine HTTP status code (explicit apim-response > status_mapping > null_result_status_code > default_status_code > 200)
	const tStatus = performance.now();
	let statusCode = explicitStatusCode ?? policy.default_status_code ?? 200;

	if (explicitStatusCode === undefined) {
		if (policy.status_mapping && policy.status_mapping.length > 0) {
			for (const rule of policy.status_mapping) {
				const actual = getByPath(body, rule.path);
				if (evaluateCondition(actual, rule.operator, rule.value)) {
					statusCode = rule.status_code;
					break;
				}
			}
		}

		if (
			(body === null || body === undefined) &&
			policy.null_result_status_code !== undefined &&
			policy.null_result_status_code !== null
		) {
			statusCode = policy.null_result_status_code;
		}
	}

	trace.push({
		stage: 'outbound_status',
		status: 'ok',
		duration_ms: roundMs(performance.now() - tStatus),
		message: `Resolved HTTP status ${statusCode}`,
		details: { statusCode },
	});

	// 3. Outbound Field Filtering (endpoint allowlist/denylist + API global outbound_strip_fields)
	const tFilter = performance.now();
	const hasEndpointFilter = policy.body_filter && policy.body_filter.mode !== 'none' && policy.body_filter.fields.length > 0;
	const hasGlobalStrip = globalPolicies?.outbound_strip_fields && globalPolicies.outbound_strip_fields.length > 0;

	if (hasEndpointFilter || hasGlobalStrip) {
		if (hasEndpointFilter) {
			body = applyFieldFilter(body, policy.body_filter);
		}
		if (hasGlobalStrip) {
			body = applyFieldFilter(body, {
				mode: 'denylist',
				fields: globalPolicies!.outbound_strip_fields!,
			});
		}
		trace.push({
			stage: 'outbound_filter',
			status: 'ok',
			duration_ms: roundMs(performance.now() - tFilter),
			message: 'Applied outbound field filtering',
			details: {
				endpointMode: policy.body_filter?.mode ?? 'none',
				globalStrippedCount: globalPolicies?.outbound_strip_fields?.length ?? 0,
			},
		});
	} else {
		trace.push({ stage: 'outbound_filter', status: 'skipped', duration_ms: 0 });
	}

	// 4. Outbound Field Masking / Redaction (PII protection)
	const tMask = performance.now();
	if (policy.mask_fields && policy.mask_fields.length > 0) {
		for (const rule of policy.mask_fields) {
			if (!rule.path) continue;
			transformByPath(body, rule.path, (val) => maskValue(val, rule.style));
		}
		trace.push({
			stage: 'outbound_mask',
			status: 'ok',
			duration_ms: roundMs(performance.now() - tMask),
			message: `Masked ${policy.mask_fields.length} field rule(s)`,
			details: { rules: policy.mask_fields },
		});
	} else {
		trace.push({ stage: 'outbound_mask', status: 'skipped', duration_ms: 0 });
	}

	// 5. Outbound Transformation (rename fields & wrap template)
	const tTrans = performance.now();
	let transformed = false;

	if (policy.rename_fields && Object.keys(policy.rename_fields).length > 0) {
		renameFields(body, policy.rename_fields);
		transformed = true;
	}

	if (policy.wrap_template && Object.keys(policy.wrap_template).length > 0) {
		const ctx: TemplateContext = {
			...input.templateContext,
			flow: {
				...input.templateContext.flow,
				result: body,
				status: statusCode,
			},
		};
		body = renderTemplate(policy.wrap_template, ctx);
		transformed = true;
	}

	trace.push({
		stage: 'outbound_transform',
		status: transformed ? 'ok' : 'skipped',
		duration_ms: roundMs(performance.now() - tTrans),
		message: transformed ? 'Transformed outbound response body' : undefined,
	});

	// 6. Outbound Header Policies (explicit headers -> global headers -> endpoint headers)
	const tHeaders = performance.now();
	const tplCtx: TemplateContext = {
		...input.templateContext,
		flow: {
			...input.templateContext.flow,
			result: body,
			status: statusCode,
		},
	};
	let responseHeaders: Record<string, string> = {};
	if (explicitHeaders) {
		for (const [k, v] of Object.entries(explicitHeaders)) {
			responseHeaders[k.toLowerCase()] = v;
		}
	}
	responseHeaders = applyHeaderPolicy(responseHeaders, globalPolicies?.outbound_headers, tplCtx);
	responseHeaders = applyHeaderPolicy(responseHeaders, policy.headers, tplCtx);

	trace.push({
		stage: 'outbound_headers',
		status: Object.keys(responseHeaders).length > 0 ? 'ok' : 'skipped',
		duration_ms: roundMs(performance.now() - tHeaders),
		details: { headers: responseHeaders },
	});

	return {
		statusCode,
		headers: responseHeaders,
		body,
	};
}

function roundMs(ms: number): number {
	return Math.round(ms * 100) / 100;
}

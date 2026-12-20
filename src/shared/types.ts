import type { HttpMethod } from './constants.js';

export type ApiStatus = 'active' | 'inactive' | 'deprecated';
export type EndpointStatus = 'active' | 'inactive';
export type SubscriptionStatus = 'active' | 'suspended' | 'revoked';

export type AuthMode =
	| 'none'
	| 'api_key'
	| 'directus_token'
	| 'directus_role'
	| 'api_key_or_token'
	| 'api_key_and_token'
	| 'hmac_sha256';

export type AccountabilityMode = 'inherit' | 'public' | 'admin' | 'role';

export type FlowTriggerKind = 'operation' | 'webhook';

export type RateLimitKeyBy = 'ip' | 'subscription' | 'user' | 'global';

export type MaskStyle = 'full' | 'partial' | 'email' | 'last4' | 'hash';

export type FilterMode = 'none' | 'allowlist' | 'denylist';

export type ConditionOperator =
	| 'eq'
	| 'neq'
	| 'in'
	| 'not_in'
	| 'contains'
	| 'starts_with'
	| 'ends_with'
	| 'regex'
	| 'exists'
	| 'not_exists'
	| 'gt'
	| 'gte'
	| 'lt'
	| 'lte';

export interface CorsPolicy {
	enabled: boolean;
	allow_origins: string[];
	allow_methods?: HttpMethod[];
	allow_headers?: string[];
	expose_headers?: string[];
	allow_credentials?: boolean;
	max_age?: number;
}

export interface RateLimitPolicy {
	enabled: boolean;
	requests: number;
	window_seconds: number;
	key_by: RateLimitKeyBy;
}

export interface IpFilterPolicy {
	enabled: boolean;
	allowlist?: string[];
	denylist?: string[];
}

export interface HmacPolicy {
	header_name: string;
	secret: string;
	prefix?: string; // e.g. "sha256="
}

export interface SchemaFieldRule {
	type?: 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array' | 'any';
	required?: boolean;
	nullable?: boolean;
	min?: number;
	max?: number;
	minLength?: number;
	maxLength?: number;
	pattern?: string;
	enum?: unknown[];
	format?: 'email' | 'uuid' | 'uri' | 'date-time';
	description?: string;
	properties?: Record<string, SchemaFieldRule>;
	items?: SchemaFieldRule;
	additionalProperties?: boolean;
}

export interface InputValidationPolicy {
	enabled: boolean;
	status_code?: 400 | 422;
	max_body_bytes?: number;
	allowed_content_types?: string[];
	required_headers?: string[];
	required_query?: string[];
	query_schema?: Record<string, SchemaFieldRule>;
	body_schema?: Record<string, SchemaFieldRule>;
	strip_unknown_body_fields?: boolean;
}

export interface HeaderTransformPolicy {
	set?: Record<string, string>;
	remove?: string[];
	rename?: Record<string, string>;
	allowed_only?: string[];
}

export interface FieldFilterPolicy {
	mode: FilterMode;
	fields: string[];
}

export interface ConditionalRejectRule {
	name?: string;
	source: 'body' | 'query' | 'headers' | 'params' | 'auth' | 'subscription';
	path: string;
	operator: ConditionOperator;
	value?: unknown;
	status_code: number;
	message: string;
	error_code?: string;
}

export interface InboundPolicy {
	headers?: HeaderTransformPolicy;
	query_filter?: FieldFilterPolicy;
	body_filter?: FieldFilterPolicy;
	validation?: InputValidationPolicy;
	rename_body_fields?: Record<string, string>;
	inject_body_fields?: Record<string, unknown>;
	/**
	 * Optional payload template sent to Directus Flow's `$trigger`.
	 * When omitted, sends a structured envelope `{ method, path, params, query, headers, body, context }`.
	 */
	trigger_payload_template?: Record<string, unknown> | null;
	reject_rules?: ConditionalRejectRule[];
}

export interface MaskRule {
	path: string;
	style: MaskStyle;
}

export interface StatusMappingRule {
	name?: string;
	/**
	 * Dot-path inside the flow output to inspect, or "$" to inspect the root value itself.
	 */
	path: string;
	operator: ConditionOperator;
	value?: unknown;
	status_code: number;
}

export interface OutboundPolicy {
	headers?: HeaderTransformPolicy;
	body_filter?: FieldFilterPolicy;
	mask_fields?: MaskRule[];
	rename_fields?: Record<string, string>;
	/**
	 * Extract a nested path from the flow result before filtering/wrapping (e.g. "data" or "result.items").
	 */
	extract_path?: string | null;
	/**
	 * Optional response wrapper template using `{{flow.result}}`, `{{request.id}}`, etc.
	 */
	wrap_template?: Record<string, unknown> | null;
	/**
	 * Default HTTP status code when flow succeeds without explicit status. Defaults to 200.
	 */
	default_status_code?: number;
	/**
	 * Status code to return when flow result is null/undefined (e.g. 404 or 204).
	 */
	null_result_status_code?: number | null;
	status_mapping?: StatusMappingRule[];
	/**
	 * Optional output schema documented in OpenAPI 3.1.
	 */
	response_schema?: Record<string, SchemaFieldRule>;
}

export interface CachePolicy {
	enabled: boolean;
	ttl_seconds: number;
	vary_by_query?: boolean;
	vary_by_headers?: string[];
	vary_by_subscription?: boolean;
}

export interface MockPolicy {
	enabled: boolean;
	status_code: number;
	headers?: Record<string, string>;
	body: unknown;
}

export interface ApiGlobalPolicies {
	cors?: CorsPolicy;
	rate_limit?: RateLimitPolicy;
	ip_filter?: IpFilterPolicy;
	inbound_headers?: HeaderTransformPolicy;
	outbound_headers?: HeaderTransformPolicy;
	outbound_strip_fields?: string[];
}

export interface ApimApi {
	id: string;
	name: string;
	slug: string;
	description: string | null;
	version: string;
	base_path: string;
	status: ApiStatus;
	default_auth_mode: AuthMode;
	expose_openapi: boolean;
	global_policies: ApiGlobalPolicies;
	date_created: string;
	date_updated: string;
}

export interface ApimEndpoint {
	id: string;
	api_id: string;
	name: string;
	description: string | null;
	method: HttpMethod;
	path: string;
	status: EndpointStatus;
	flow_id: string | null;
	flow_trigger_type: FlowTriggerKind;
	protect_direct_trigger: boolean;
	accountability_mode: AccountabilityMode;
	accountability_role: string | null;
	auth_mode: AuthMode | null; // null inherits from API default_auth_mode
	allowed_roles: string[];
	hmac_config: HmacPolicy | null;
	rate_limit: RateLimitPolicy | null;
	ip_filter: IpFilterPolicy | null;
	cors: CorsPolicy | null;
	inbound_policy: InboundPolicy;
	outbound_policy: OutboundPolicy;
	cache_policy: CachePolicy | null;
	mock_policy: MockPolicy | null;
	timeout_ms: number;
	async_mode: boolean;
	log_payloads: boolean;
	date_created: string;
	date_updated: string;
}

export interface ApimSubscription {
	id: string;
	name: string;
	description: string | null;
	key_prefix: string;
	key_hash: string;
	status: SubscriptionStatus;
	api_ids: string[]; // empty means all APIs
	scopes: string[];
	rate_limit_override: RateLimitPolicy | null;
	monthly_quota: number | null;
	ip_allowlist: string[];
	expires_at: string | null;
	last_used_at: string | null;
	usage_count: number;
	date_created: string;
	date_updated: string;
}

export interface PublicApimSubscription extends Omit<ApimSubscription, 'key_hash'> {}

export interface ApimLog {
	id: string;
	request_id: string;
	api_id: string | null;
	endpoint_id: string | null;
	subscription_id: string | null;
	flow_id: string | null;
	method: string;
	path: string;
	status_code: number;
	duration_ms: number;
	flow_duration_ms: number | null;
	client_ip: string | null;
	user_id: string | null;
	cache_hit: boolean;
	error_message: string | null;
	request_summary: Record<string, unknown> | null;
	response_summary: Record<string, unknown> | null;
	trace: TraceStep[] | null;
	date_created: string;
}

export interface TraceStep {
	stage:
		| 'route'
		| 'cors'
		| 'ip_filter'
		| 'auth'
		| 'rate_limit'
		| 'cache'
		| 'inbound_headers'
		| 'inbound_validation'
		| 'inbound_filter'
		| 'inbound_reject_rules'
		| 'inbound_transform'
		| 'mock'
		| 'flow'
		| 'outbound_extract'
		| 'outbound_filter'
		| 'outbound_mask'
		| 'outbound_transform'
		| 'outbound_status'
		| 'outbound_headers'
		| 'error';
	status: 'ok' | 'skipped' | 'rejected' | 'error' | 'hit';
	duration_ms: number;
	message?: string;
	details?: unknown;
}

export interface ApimResponseEnvelope {
	__directus_apim_response__: true;
	status_code: number;
	headers?: Record<string, string>;
	content_type?: string;
	body: unknown;
}

export interface DirectusFlowSummary {
	id: string;
	name: string;
	status: string;
	trigger: string | null;
	options: Record<string, unknown> | null;
	accountability: string | null;
	icon: string | null;
	color: string | null;
	description: string | null;
}

export interface GatewayRequestInput {
	method: HttpMethod;
	path: string;
	headers: Record<string, string | string[] | undefined>;
	query: Record<string, unknown>;
	body: unknown;
	rawBody?: Buffer | string;
	ip: string | null;
	accountability?: {
		user?: string | null;
		role?: string | null;
		roles?: string[];
		admin?: boolean;
		app?: boolean;
		ip?: string | null;
		userAgent?: string | null;
		origin?: string | null;
		[key: string]: unknown;
	} | null;
	schema?: unknown;
	traceEnabled?: boolean;
}

export interface GatewayExecutionResult {
	matched: boolean;
	requestId: string;
	statusCode: number;
	headers: Record<string, string>;
	body: unknown;
	contentType: string;
	durationMs: number;
	flowDurationMs: number | null;
	cacheHit: boolean;
	api?: ApimApi;
	endpoint?: ApimEndpoint;
	subscription?: PublicApimSubscription;
	trace: TraceStep[];
	errorMessage?: string;
}

<template>
	<div class="drawer-backdrop" @click.self="$emit('close')">
		<div class="drawer-panel">
			<div class="drawer-head">
				<div>
					<h3>{{ endpoint ? 'Edit Endpoint Policies' : 'Register New Endpoint' }}</h3>
					<div class="drawer-sub mono">
						{{ form.method }} {{ fullPreviewPath }}
					</div>
				</div>
				<button type="button" class="close-btn" @click="$emit('close')">&times;</button>
			</div>

			<!-- 4-Stage Azure APIM Pipeline Stepper Tabs -->
			<div class="stage-tabs">
				<button
					v-for="tab in stageTabs"
					:key="tab.id"
					type="button"
					class="stage-tab"
					:class="{ active: activeStage === tab.id }"
					@click="activeStage = tab.id"
				>
					<span class="stage-num">{{ tab.num }}</span>
					<span>{{ tab.label }}</span>
				</button>
			</div>

			<div class="drawer-body">
				<!-- STAGE 1: FRONTEND (Route, Auth, Rate Limit, IP, CORS) -->
				<div v-if="activeStage === 'frontend'" class="form-grid">
					<label class="field">
						<span>Endpoint Name *</span>
						<input v-model="form.name" type="text" placeholder="Get Order By ID" />
					</label>
					<label class="field">
						<span>Status</span>
						<select v-model="form.status">
							<option value="active">Active</option>
							<option value="inactive">Inactive</option>
						</select>
					</label>
					<label class="field">
						<span>HTTP Method *</span>
						<select v-model="form.method">
							<option v-for="m in methods" :key="m" :value="m">{{ m }}</option>
						</select>
					</label>
					<label class="field">
						<span>Route Path Template * (supports :param or {param})</span>
						<input v-model="form.path" type="text" placeholder="/:orderId" />
					</label>
					<label class="field full">
						<span>Description</span>
						<input v-model="form.description" type="text" placeholder="Short summary for OpenAPI & docs" />
					</label>

					<div class="section-divider full">Authentication &amp; Access Control</div>

					<label class="field">
						<span>Authentication Mode</span>
						<select v-model="form.auth_mode">
							<option value="">Inherit from API ({{ api.default_auth_mode }})</option>
							<option value="none">None (Public)</option>
							<option value="api_key">Subscription API Key</option>
							<option value="directus_token">Directus Bearer Token / Session</option>
							<option value="directus_role">Directus Role Check</option>
							<option value="api_key_or_token">API Key OR Directus Token</option>
							<option value="api_key_and_token">API Key AND Directus Token</option>
							<option value="hmac_sha256">HMAC-SHA256 Webhook Signature</option>
						</select>
					</label>
					<label class="field">
						<span>Timeout (ms)</span>
						<input v-model.number="form.timeout_ms" type="number" min="500" max="300000" />
					</label>

					<div v-if="effectiveAuthMode === 'directus_role'" class="field full">
						<span>Allowed Directus Roles</span>
						<div class="role-checks">
							<label v-for="r in roles" :key="r.id" class="checkbox-inline">
								<input
									type="checkbox"
									:checked="form.allowed_roles.includes(r.id)"
									@change="toggleRole(r.id)"
								/>
								<span>{{ r.name }}</span>
							</label>
						</div>
					</div>

					<template v-if="effectiveAuthMode === 'hmac_sha256'">
						<label class="field">
							<span>HMAC Header Name</span>
							<input v-model="form.hmac_header" type="text" placeholder="x-hub-signature-256" />
						</label>
						<label class="field">
							<span>Signature Prefix (optional)</span>
							<input v-model="form.hmac_prefix" type="text" placeholder="sha256=" />
						</label>
						<label class="field full">
							<span>HMAC Shared Secret</span>
							<input v-model="form.hmac_secret" type="password" placeholder="whsec_..." />
						</label>
					</template>

					<div class="section-divider full">Rate Limiting &amp; Logging</div>

					<label class="checkbox-field full">
						<input v-model="form.rate_limit_enabled" type="checkbox" />
						<span>Enable Endpoint Rate Limiting</span>
					</label>
					<template v-if="form.rate_limit_enabled">
						<label class="field">
							<span>Max Requests</span>
							<input v-model.number="form.rate_limit_requests" type="number" min="1" />
						</label>
						<label class="field">
							<span>Window (seconds)</span>
							<input v-model.number="form.rate_limit_window" type="number" min="1" />
						</label>
						<label class="field full">
							<span>Rate Limit Key</span>
							<select v-model="form.rate_limit_key_by">
								<option value="ip">Client IP</option>
								<option value="subscription">Subscription API Key</option>
								<option value="user">Directus User</option>
								<option value="global">Global (All Callers)</option>
							</select>
						</label>
					</template>

					<label class="checkbox-field full">
						<input v-model="form.log_payloads" type="checkbox" />
						<span>Capture redacted request/response summaries in audit logs</span>
					</label>
				</div>

				<!-- STAGE 2: INBOUND POLICIES (Input Validation, Filtering, Transformation) -->
				<div v-else-if="activeStage === 'inbound'" class="form-grid">
					<div class="section-divider full">Input Field Filtering (Anti Over-Posting / Mass Assignment)</div>

					<label class="field">
						<span>Body Filter Mode</span>
						<select v-model="form.in_body_filter_mode">
							<option value="none">None (Pass Through)</option>
							<option value="allowlist">Allowlist (Keep ONLY listed fields)</option>
							<option value="denylist">Denylist (Strip listed fields)</option>
						</select>
					</label>
					<label class="field">
						<span>Query Filter Mode</span>
						<select v-model="form.in_query_filter_mode">
							<option value="none">None (Pass Through)</option>
							<option value="allowlist">Allowlist (Keep ONLY listed params)</option>
							<option value="denylist">Denylist (Strip listed params)</option>
						</select>
					</label>
					<label v-if="form.in_body_filter_mode !== 'none'" class="field full">
						<span>Body Field Paths (comma-separated, supports dot-paths, <code>items[].field</code>, <code>**.secret</code>)</span>
						<input
							v-model="form.in_body_filter_fields"
							type="text"
							placeholder="customer_id, items[].sku, items[].qty"
						/>
					</label>
					<label v-if="form.in_query_filter_mode !== 'none'" class="field full">
						<span>Query Parameter Names (comma-separated)</span>
						<input v-model="form.in_query_filter_fields" type="text" placeholder="limit, offset, status" />
					</label>

					<div class="section-divider full">Inbound Schema &amp; Request Validation</div>

					<label class="checkbox-field full">
						<input v-model="form.in_val_enabled" type="checkbox" />
						<span>Enable Inbound Request Validation (reject invalid requests before invoking Flow)</span>
					</label>

					<template v-if="form.in_val_enabled">
						<label class="field">
							<span>Validation Error Status</span>
							<select v-model.number="form.in_val_status">
								<option :value="400">400 Bad Request</option>
								<option :value="422">422 Unprocessable Entity</option>
							</select>
						</label>
						<label class="field">
							<span>Max Body Bytes (optional)</span>
							<input v-model.number="form.in_val_max_bytes" type="number" min="0" placeholder="65536" />
						</label>
						<label class="field">
							<span>Required Headers (comma-separated)</span>
							<input v-model="form.in_val_req_headers" type="text" placeholder="x-tenant-id" />
						</label>
						<label class="field">
							<span>Required Query Params (comma-separated)</span>
							<input v-model="form.in_val_req_query" type="text" placeholder="currency" />
						</label>
						<label class="checkbox-field full">
							<input v-model="form.in_val_strip_unknown" type="checkbox" />
							<span>Strip unknown body fields not declared in Body Schema</span>
						</label>
						<label class="field full">
							<span>Body Validation Schema JSON (also drives OpenAPI 3.1!)</span>
							<textarea v-model="form.in_val_body_schema_json" rows="6" class="code-area"></textarea>
						</label>
					</template>

					<div class="section-divider full">Inbound Transformation &amp; Advanced JSON</div>

					<label class="field full">
						<span>Rename Body Fields JSON (<code>{"old_key": "new_key"}</code>)</span>
						<textarea v-model="form.in_rename_json" rows="3" class="code-area"></textarea>
					</label>
					<label class="field full">
						<span>Inject Body Fields JSON (supports <code>&#123;&#123;params.id&#125;&#125;</code>, <code>&#123;&#123;auth.user&#125;&#125;</code>, <code>&#123;&#123;subscription.name&#125;&#125;</code>, <code>&#123;&#123;now&#125;&#125;</code>)</span>
						<textarea v-model="form.in_inject_json" rows="3" class="code-area"></textarea>
					</label>
					<label class="field full">
						<span>Custom Flow <code>$trigger</code> Payload Template JSON (leave empty for default structured envelope)</span>
						<textarea v-model="form.in_template_json" rows="4" class="code-area"></textarea>
					</label>
					<label class="field full">
						<span>Conditional Reject Rules JSON (array of <code>{source, path, operator, value, status_code, message}</code>)</span>
						<textarea v-model="form.in_reject_rules_json" rows="3" class="code-area"></textarea>
					</label>
				</div>

				<!-- STAGE 3: BACKEND (Directus Flow Integration) -->
				<div v-else-if="activeStage === 'backend'" class="form-grid">
					<div class="section-divider full">Directus Flow Target (Azure Logic Apps Equivalent)</div>

					<label class="field full">
						<span>Target Directus Flow</span>
						<select v-model="form.flow_id" @change="onFlowSelected">
							<option value="">— Select a Directus Flow —</option>
							<optgroup label="Another Flow (operation) — Recommended (Private behind APIM)">
								<option v-for="f in operationFlows" :key="f.id" :value="f.id">
									{{ f.name }} [{{ f.status }}]
								</option>
							</optgroup>
							<optgroup label="Webhook Trigger (webhook)">
								<option v-for="f in webhookFlows" :key="f.id" :value="f.id">
									{{ f.name }} [{{ f.options?.method || 'GET' }} · {{ f.status }}]
								</option>
							</optgroup>
						</select>
					</label>

					<div v-if="selectedFlow && selectedFlow.trigger === 'operation' && !selectedFlow.options?.return" class="hint-box warn full">
						<strong>Heads up:</strong> This Flow's <em>Response Body</em> trigger setting is currently empty, so Directus will return <code>null</code>. Set <strong>Response Body = Data of Last Operation</strong> in the Flow's trigger settings (or add an <strong>APIM HTTP Response</strong> operation at the end).
					</div>

					<div v-if="selectedFlow && selectedFlow.status !== 'active'" class="hint-box err full">
						<strong>Warning:</strong> Target Flow "{{ selectedFlow.name }}" is currently <code>{{ selectedFlow.status }}</code>. Activate it in Directus Settings &rarr; Flows.
					</div>

					<label class="field">
						<span>Flow Trigger Kind</span>
						<select v-model="form.flow_trigger_type">
							<option value="operation">Another Flow (operation — private)</option>
							<option value="webhook">Webhook Trigger (webhook)</option>
						</select>
					</label>

					<label class="field">
						<span>Flow Accountability Mode</span>
						<select v-model="form.accountability_mode">
							<option value="inherit">Inherit Caller Accountability</option>
							<option value="public">Public (Anonymous)</option>
							<option value="admin">Admin (Elevated)</option>
							<option value="role">Specific Directus Role</option>
						</select>
					</label>

					<label v-if="form.accountability_mode === 'role'" class="field full">
						<span>Execution Role</span>
						<select v-model="form.accountability_role">
							<option value="">— Select Role —</option>
							<option v-for="r in roles" :key="r.id" :value="r.id">{{ r.name }}</option>
						</select>
					</label>

					<label v-if="form.flow_trigger_type === 'webhook'" class="checkbox-field full">
						<input v-model="form.protect_direct_trigger" type="checkbox" />
						<span>
							<strong>Lock down direct <code>/flows/trigger/{{ form.flow_id || ':id' }}</code> access</strong>
							(blocks bypassing APIM policies, just like securing a Logic App behind Azure APIM)
						</span>
					</label>

					<label class="checkbox-field full">
						<input v-model="form.async_mode" type="checkbox" />
						<span>Async Fire-and-Forget (immediately return <code>202 Accepted</code> with <code>request_id</code>)</span>
					</label>

					<div class="section-divider full">Mock Response Mode (API-First Prototyping)</div>

					<label class="checkbox-field full">
						<input v-model="form.mock_enabled" type="checkbox" />
						<span>Enable Mock Response (bypass Directus Flow and return static mock payload through Outbound Policies)</span>
					</label>

					<template v-if="form.mock_enabled">
						<label class="field">
							<span>Mock HTTP Status Code</span>
							<input v-model.number="form.mock_status" type="number" min="100" max="599" />
						</label>
						<label class="field full">
							<span>Mock Body JSON</span>
							<textarea v-model="form.mock_body_json" rows="5" class="code-area"></textarea>
						</label>
					</template>
				</div>

				<!-- STAGE 4: OUTBOUND POLICIES (Output Filtering, PII Masking, Reshaping, Status, Cache) -->
				<div v-else-if="activeStage === 'outbound'" class="form-grid">
					<div class="section-divider full">Output Field Filtering</div>

					<label class="field">
						<span>Output Body Filter Mode</span>
						<select v-model="form.out_body_filter_mode">
							<option value="none">None (Return All)</option>
							<option value="allowlist">Allowlist (Expose ONLY safe fields)</option>
							<option value="denylist">Denylist (Strip sensitive/internal fields)</option>
						</select>
					</label>
					<label class="field">
						<span>Extract Nested Path (optional)</span>
						<input v-model="form.out_extract_path" type="text" placeholder="e.g. data or result.items" />
					</label>

					<label v-if="form.out_body_filter_mode !== 'none'" class="field full">
						<span>Output Field Paths (comma-separated, works on objects &amp; arrays; use <code>**.password</code> for recursive strip)</span>
						<input
							v-model="form.out_body_filter_fields"
							type="text"
							placeholder="id, order_number, total, customer.name, **.internal_notes"
						/>
					</label>

					<div class="section-divider full">PII Masking &amp; Redaction</div>

					<div class="field full">
						<div class="row-list-head">
							<span>Mask Rules</span>
							<v-button x-small secondary @click="addMaskRule">+ Add Mask Rule</v-button>
						</div>
						<div v-for="(rule, idx) in form.out_mask_rules" :key="idx" class="inline-rule-row">
							<input v-model="rule.path" type="text" placeholder="customer.email or **.ssn" />
							<select v-model="rule.style">
								<option value="email">Email (ab***@domain.com)</option>
								<option value="last4">Last 4 (****1234)</option>
								<option value="partial">Partial (ab****yz)</option>
								<option value="full">Full (********)</option>
								<option value="hash">SHA-256 Hash</option>
							</select>
							<button type="button" class="remove-row-btn" @click="form.out_mask_rules.splice(idx, 1)">&times;</button>
						</div>
					</div>

					<div class="section-divider full">Status Codes, Reshaping &amp; Response Caching</div>

					<label class="field">
						<span>Default HTTP Status Code</span>
						<input v-model.number="form.out_default_status" type="number" min="100" max="599" />
					</label>
					<label class="field">
						<span>Null/Empty Result Status (optional, e.g. 404 or 204)</span>
						<input v-model="form.out_null_status" type="number" min="100" max="599" placeholder="Leave blank for default" />
					</label>

					<label class="field full">
						<span>Rename Output Fields JSON (<code>{"db_col": "publicField"}</code>)</span>
						<textarea v-model="form.out_rename_json" rows="3" class="code-area"></textarea>
					</label>
					<label class="field full">
						<span>Response Envelope Wrap Template JSON (use <code>&#123;&#123;flow.result&#125;&#125;</code>, <code>&#123;&#123;request.id&#125;&#125;</code>, <code>&#123;&#123;now&#125;&#125;</code>)</span>
						<textarea
							v-model="form.out_wrap_json"
							rows="4"
							class="code-area"
							placeholder='{"status": "ok", "requestId": "{{request.id}}", "data": "{{flow.result}}"}'
						></textarea>
					</label>
					<label class="field full">
						<span>Status Code Mapping Rules JSON (array of <code>{path, operator, value, status_code}</code>)</span>
						<textarea v-model="form.out_status_map_json" rows="3" class="code-area"></textarea>
					</label>
					<label class="field full">
						<span>Response Headers Policy JSON (<code>{"set": {"Cache-Control": "no-store"}, "remove": ["x-powered-by"]}</code>)</span>
						<textarea v-model="form.out_headers_json" rows="3" class="code-area"></textarea>
					</label>

					<label class="checkbox-field full">
						<input v-model="form.cache_enabled" type="checkbox" />
						<span>Enable GET Response Caching</span>
					</label>
					<template v-if="form.cache_enabled">
						<label class="field">
							<span>Cache TTL (seconds)</span>
							<input v-model.number="form.cache_ttl" type="number" min="1" />
						</label>
						<label class="checkbox-field">
							<input v-model="form.cache_vary_query" type="checkbox" />
							<span>Vary by Query Parameters</span>
						</label>
					</template>
				</div>
			</div>

			<div class="drawer-foot">
				<v-button secondary @click="$emit('close')">Cancel</v-button>
				<v-button :loading="saving" @click="saveEndpoint">
					{{ endpoint ? 'Save Endpoint Policies' : 'Create Endpoint' }}
				</v-button>
			</div>
		</div>
	</div>
</template>

<script setup lang="ts">
import { useApi } from '@directus/extensions-sdk';
import { computed, ref } from 'vue';
import type { HttpMethod } from '../../shared/constants.js';
import type {
	ApimApi,
	ApimEndpoint,
	AuthMode,
	DirectusFlowSummary,
	FilterMode,
	MaskRule,
	RateLimitKeyBy,
} from '../../shared/types.js';
import type { RoleSummary } from '../module.vue';

const props = defineProps<{
	api: ApimApi;
	endpoint: ApimEndpoint | null;
	flows: DirectusFlowSummary[];
	roles: RoleSummary[];
}>();

const emit = defineEmits<{
	(e: 'close'): void;
	(e: 'saved'): void;
	(e: 'notify', payload: { type: 'success' | 'error' | 'info'; message: string }): void;
}>();

const apiClient = useApi();
const saving = ref(false);
const activeStage = ref<'frontend' | 'inbound' | 'backend' | 'outbound'>('frontend');

const methods: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

const stageTabs = [
	{ id: 'frontend' as const, num: 1, label: 'Frontend & Auth' },
	{ id: 'inbound' as const, num: 2, label: 'Inbound Filtering' },
	{ id: 'backend' as const, num: 3, label: 'Directus Flow' },
	{ id: 'outbound' as const, num: 4, label: 'Outbound Filtering' },
];

const ep = props.endpoint;

const form = ref({
	name: ep?.name ?? '',
	description: ep?.description ?? '',
	method: (ep?.method ?? 'GET') as HttpMethod,
	path: ep?.path ?? '/',
	status: (ep?.status ?? 'active') as 'active' | 'inactive',
	auth_mode: (ep?.auth_mode ?? '') as '' | AuthMode,
	allowed_roles: [...(ep?.allowed_roles ?? [])],
	hmac_header: ep?.hmac_config?.header_name ?? 'x-signature-256',
	hmac_prefix: ep?.hmac_config?.prefix ?? 'sha256=',
	hmac_secret: ep?.hmac_config?.secret ?? '',
	timeout_ms: ep?.timeout_ms ?? 30000,
	log_payloads: ep?.log_payloads ?? false,

	rate_limit_enabled: Boolean(ep?.rate_limit?.enabled),
	rate_limit_requests: ep?.rate_limit?.requests ?? 60,
	rate_limit_window: ep?.rate_limit?.window_seconds ?? 60,
	rate_limit_key_by: (ep?.rate_limit?.key_by ?? 'ip') as RateLimitKeyBy,

	// Inbound
	in_body_filter_mode: (ep?.inbound_policy?.body_filter?.mode ?? 'none') as FilterMode,
	in_body_filter_fields: (ep?.inbound_policy?.body_filter?.fields ?? []).join(', '),
	in_query_filter_mode: (ep?.inbound_policy?.query_filter?.mode ?? 'none') as FilterMode,
	in_query_filter_fields: (ep?.inbound_policy?.query_filter?.fields ?? []).join(', '),
	in_val_enabled: Boolean(ep?.inbound_policy?.validation?.enabled),
	in_val_status: (ep?.inbound_policy?.validation?.status_code ?? 400) as 400 | 422,
	in_val_max_bytes: ep?.inbound_policy?.validation?.max_body_bytes ?? 0,
	in_val_req_headers: (ep?.inbound_policy?.validation?.required_headers ?? []).join(', '),
	in_val_req_query: (ep?.inbound_policy?.validation?.required_query ?? []).join(', '),
	in_val_strip_unknown: Boolean(ep?.inbound_policy?.validation?.strip_unknown_body_fields),
	in_val_body_schema_json: ep?.inbound_policy?.validation?.body_schema
		? JSON.stringify(ep.inbound_policy.validation.body_schema, null, 2)
		: '',
	in_rename_json: ep?.inbound_policy?.rename_body_fields
		? JSON.stringify(ep.inbound_policy.rename_body_fields, null, 2)
		: '',
	in_inject_json: ep?.inbound_policy?.inject_body_fields
		? JSON.stringify(ep.inbound_policy.inject_body_fields, null, 2)
		: '',
	in_template_json: ep?.inbound_policy?.trigger_payload_template
		? JSON.stringify(ep.inbound_policy.trigger_payload_template, null, 2)
		: '',
	in_reject_rules_json: ep?.inbound_policy?.reject_rules?.length
		? JSON.stringify(ep.inbound_policy.reject_rules, null, 2)
		: '',

	// Backend Flow
	flow_id: ep?.flow_id ?? '',
	flow_trigger_type: (ep?.flow_trigger_type ?? 'operation') as 'operation' | 'webhook',
	protect_direct_trigger: ep?.protect_direct_trigger ?? false,
	accountability_mode: (ep?.accountability_mode ?? 'inherit') as 'inherit' | 'public' | 'admin' | 'role',
	accountability_role: ep?.accountability_role ?? '',
	async_mode: ep?.async_mode ?? false,
	mock_enabled: Boolean(ep?.mock_policy?.enabled),
	mock_status: ep?.mock_policy?.status_code ?? 200,
	mock_body_json: ep?.mock_policy?.body !== undefined ? JSON.stringify(ep.mock_policy.body, null, 2) : '{\n  "ok": true\n}',

	// Outbound
	out_body_filter_mode: (ep?.outbound_policy?.body_filter?.mode ?? 'none') as FilterMode,
	out_body_filter_fields: (ep?.outbound_policy?.body_filter?.fields ?? []).join(', '),
	out_extract_path: ep?.outbound_policy?.extract_path ?? '',
	out_mask_rules: (ep?.outbound_policy?.mask_fields ?? []).map((r) => ({ ...r })) as MaskRule[],
	out_default_status: ep?.outbound_policy?.default_status_code ?? 200,
	out_null_status: ep?.outbound_policy?.null_result_status_code ?? ('' as number | ''),
	out_rename_json: ep?.outbound_policy?.rename_fields
		? JSON.stringify(ep.outbound_policy.rename_fields, null, 2)
		: '',
	out_wrap_json: ep?.outbound_policy?.wrap_template
		? JSON.stringify(ep.outbound_policy.wrap_template, null, 2)
		: '',
	out_status_map_json: ep?.outbound_policy?.status_mapping?.length
		? JSON.stringify(ep.outbound_policy.status_mapping, null, 2)
		: '',
	out_headers_json: ep?.outbound_policy?.headers
		? JSON.stringify(ep.outbound_policy.headers, null, 2)
		: '',
	cache_enabled: Boolean(ep?.cache_policy?.enabled),
	cache_ttl: ep?.cache_policy?.ttl_seconds ?? 60,
	cache_vary_query: ep?.cache_policy?.vary_by_query !== false,
});

const operationFlows = computed(() => props.flows.filter((f) => f.trigger === 'operation'));
const webhookFlows = computed(() => props.flows.filter((f) => f.trigger === 'webhook'));
const selectedFlow = computed(() => props.flows.find((f) => f.id === form.value.flow_id) ?? null);
const effectiveAuthMode = computed(() => form.value.auth_mode || props.api.default_auth_mode);

const fullPreviewPath = computed(() => {
	const b = props.api.base_path.replace(/\/+$/, '');
	const s = form.value.path === '/' ? '' : form.value.path.startsWith('/') ? form.value.path : `/${form.value.path}`;
	return `${b}${s}` || '/';
});

function onFlowSelected() {
	if (selectedFlow.value?.trigger === 'webhook') {
		form.value.flow_trigger_type = 'webhook';
	} else if (selectedFlow.value?.trigger === 'operation') {
		form.value.flow_trigger_type = 'operation';
	}
}

function toggleRole(roleId: string) {
	const idx = form.value.allowed_roles.indexOf(roleId);
	if (idx >= 0) form.value.allowed_roles.splice(idx, 1);
	else form.value.allowed_roles.push(roleId);
}

function addMaskRule() {
	form.value.out_mask_rules.push({ path: '', style: 'email' });
}

function splitCsv(raw: string): string[] {
	return raw
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean);
}

function parseOptionalJson<T>(raw: string, label: string): T | undefined {
	const trimmed = raw.trim();
	if (!trimmed) return undefined;
	try {
		return JSON.parse(trimmed) as T;
	} catch {
		throw new Error(`Invalid JSON in "${label}".`);
	}
}

async function saveEndpoint() {
	try {
		const inboundBodySchema = parseOptionalJson<Record<string, unknown>>(
			form.value.in_val_body_schema_json,
			'Body Validation Schema',
		);
		const inRename = parseOptionalJson<Record<string, string>>(form.value.in_rename_json, 'Rename Body Fields');
		const inInject = parseOptionalJson<Record<string, unknown>>(form.value.in_inject_json, 'Inject Body Fields');
		const inTemplate = parseOptionalJson<Record<string, unknown>>(
			form.value.in_template_json,
			'Trigger Payload Template',
		);
		const inReject = parseOptionalJson<unknown[]>(form.value.in_reject_rules_json, 'Conditional Reject Rules');

		const mockBody = form.value.mock_enabled
			? parseOptionalJson<unknown>(form.value.mock_body_json, 'Mock Body JSON') ?? {}
			: undefined;

		const outRename = parseOptionalJson<Record<string, string>>(form.value.out_rename_json, 'Rename Output Fields');
		const outWrap = parseOptionalJson<Record<string, unknown>>(form.value.out_wrap_json, 'Response Wrap Template');
		const outStatusMap = parseOptionalJson<unknown[]>(form.value.out_status_map_json, 'Status Code Mapping Rules');
		const outHeaders = parseOptionalJson<Record<string, unknown>>(
			form.value.out_headers_json,
			'Response Headers Policy',
		);

		const payload = {
			api_id: props.api.id,
			name: form.value.name,
			description: form.value.description || null,
			method: form.value.method,
			path: form.value.path,
			status: form.value.status,
			auth_mode: form.value.auth_mode || null,
			allowed_roles: form.value.allowed_roles,
			hmac_config:
				effectiveAuthMode.value === 'hmac_sha256'
					? {
							header_name: form.value.hmac_header,
							prefix: form.value.hmac_prefix,
							secret: form.value.hmac_secret,
						}
					: null,
			rate_limit: form.value.rate_limit_enabled
				? {
						enabled: true,
						requests: form.value.rate_limit_requests,
						window_seconds: form.value.rate_limit_window,
						key_by: form.value.rate_limit_key_by,
					}
				: null,
			timeout_ms: form.value.timeout_ms,
			log_payloads: form.value.log_payloads,
			flow_id: form.value.flow_id || null,
			flow_trigger_type: form.value.flow_trigger_type,
			protect_direct_trigger: form.value.protect_direct_trigger,
			accountability_mode: form.value.accountability_mode,
			accountability_role: form.value.accountability_mode === 'role' ? form.value.accountability_role || null : null,
			async_mode: form.value.async_mode,
			mock_policy: form.value.mock_enabled
				? {
						enabled: true,
						status_code: form.value.mock_status,
						body: mockBody,
					}
				: null,
			inbound_policy: {
				body_filter: {
					mode: form.value.in_body_filter_mode,
					fields: splitCsv(form.value.in_body_filter_fields),
				},
				query_filter: {
					mode: form.value.in_query_filter_mode,
					fields: splitCsv(form.value.in_query_filter_fields),
				},
				validation: {
					enabled: form.value.in_val_enabled,
					status_code: form.value.in_val_status,
					max_body_bytes: form.value.in_val_max_bytes > 0 ? form.value.in_val_max_bytes : undefined,
					required_headers: splitCsv(form.value.in_val_req_headers),
					required_query: splitCsv(form.value.in_val_req_query),
					strip_unknown_body_fields: form.value.in_val_strip_unknown,
					body_schema: inboundBodySchema,
				},
				rename_body_fields: inRename,
				inject_body_fields: inInject,
				trigger_payload_template: inTemplate ?? null,
				reject_rules: inReject,
			},
			outbound_policy: {
				body_filter: {
					mode: form.value.out_body_filter_mode,
					fields: splitCsv(form.value.out_body_filter_fields),
				},
				extract_path: form.value.out_extract_path.trim() || null,
				mask_fields: form.value.out_mask_rules.filter((r) => r.path.trim().length > 0),
				default_status_code: form.value.out_default_status || 200,
				null_result_status_code:
					form.value.out_null_status !== '' && Number.isFinite(Number(form.value.out_null_status))
						? Number(form.value.out_null_status)
						: null,
				rename_fields: outRename,
				wrap_template: outWrap ?? null,
				status_mapping: outStatusMap,
				headers: outHeaders,
			},
			cache_policy: form.value.cache_enabled
				? {
						enabled: true,
						ttl_seconds: form.value.cache_ttl,
						vary_by_query: form.value.cache_vary_query,
					}
				: null,
		};

		saving.value = true;
		if (props.endpoint) {
			await apiClient.patch(`/apim-admin/endpoints/${props.endpoint.id}`, payload);
			emit('notify', { type: 'success', message: `Updated endpoint "${payload.name}".` });
		} else {
			await apiClient.post('/apim-admin/endpoints', payload);
			emit('notify', { type: 'success', message: `Registered endpoint "${payload.method} ${fullPreviewPath.value}".` });
		}
		emit('saved');
	} catch (err: any) {
		const msg = err?.response?.data?.errors?.[0]?.message || err?.message || 'Failed to save endpoint.';
		emit('notify', { type: 'error', message: msg });
	} finally {
		saving.value = false;
	}
}
</script>

<style scoped>
.drawer-backdrop {
	position: fixed;
	inset: 0;
	background: rgba(0, 0, 0, 0.5);
	display: flex;
	justify-content: flex-end;
	z-index: 650;
}

.drawer-panel {
	width: 100%;
	max-width: 780px;
	height: 100vh;
	background: var(--theme--background, #fff);
	display: flex;
	flex-direction: column;
	box-shadow: -12px 0 40px rgba(0, 0, 0, 0.25);
}

.drawer-head {
	display: flex;
	align-items: center;
	justify-content: space-between;
	padding: 18px 24px;
	border-bottom: 1px solid var(--theme--border-color-subdued, #e2e8f0);
}

.drawer-head h3 {
	margin: 0;
	font-size: 18px;
}

.drawer-sub {
	font-size: 12px;
	color: var(--theme--primary, #6644ff);
	margin-top: 2px;
}

.close-btn {
	border: none;
	background: transparent;
	font-size: 26px;
	cursor: pointer;
	color: var(--theme--foreground-subdued, #666);
}

.stage-tabs {
	display: grid;
	grid-template-columns: repeat(4, 1fr);
	border-bottom: 1px solid var(--theme--border-color-subdued, #e2e8f0);
	background: var(--theme--background-subdued, #f8fafc);
}

.stage-tab {
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 8px;
	padding: 12px 8px;
	border: none;
	border-bottom: 2px solid transparent;
	background: transparent;
	cursor: pointer;
	font-size: 13px;
	font-weight: 600;
	color: var(--theme--foreground-subdued, #666);
}

.stage-tab.active {
	color: var(--theme--primary, #6644ff);
	border-bottom-color: var(--theme--primary, #6644ff);
	background: var(--theme--background, #fff);
}

.stage-num {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 20px;
	height: 20px;
	border-radius: 50%;
	font-size: 11px;
	background: var(--theme--background-normal, #e2e8f0);
}

.stage-tab.active .stage-num {
	background: var(--theme--primary, #6644ff);
	color: #fff;
}

.drawer-body {
	flex: 1;
	overflow-y: auto;
	padding: 20px 24px;
}

.drawer-foot {
	display: flex;
	justify-content: flex-end;
	gap: 10px;
	padding: 14px 24px;
	border-top: 1px solid var(--theme--border-color-subdued, #e2e8f0);
}

.form-grid {
	display: grid;
	grid-template-columns: 1fr 1fr;
	gap: 14px;
}

.section-divider {
	margin-top: 8px;
	padding-bottom: 6px;
	border-bottom: 1px solid var(--theme--border-color-subdued, #e2e8f0);
	font-size: 12px;
	font-weight: 700;
	text-transform: uppercase;
	letter-spacing: 0.05em;
	color: var(--theme--foreground-subdued, #666);
}

.field {
	display: flex;
	flex-direction: column;
	gap: 6px;
	font-size: 13px;
	font-weight: 500;
}

.full {
	grid-column: 1 / -1;
}

.field input,
.field select,
.field textarea {
	padding: 8px 10px;
	border-radius: var(--theme--border-radius, 6px);
	border: 1px solid var(--theme--border-color, #cbd5e1);
	background: var(--theme--background, #fff);
	color: var(--theme--foreground, #111);
	font-size: 13px;
}

.code-area {
	font-family: var(--theme--fonts--monospace--font-family, monospace);
	font-size: 12px;
}

.checkbox-field {
	display: flex;
	align-items: center;
	gap: 8px;
	font-size: 13px;
}

.role-checks {
	display: flex;
	flex-wrap: wrap;
	gap: 12px;
}

.checkbox-inline {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	font-size: 13px;
}

.hint-box {
	padding: 12px 14px;
	border-radius: var(--theme--border-radius, 6px);
	font-size: 13px;
	line-height: 1.45;
}

.hint-box.warn {
	background: #fef3c7;
	border: 1px solid #f59e0b;
	color: #78350f;
}

.hint-box.err {
	background: #fee2e2;
	border: 1px solid #ef4444;
	color: #7f1d1d;
}

.row-list-head {
	display: flex;
	align-items: center;
	justify-content: space-between;
}

.inline-rule-row {
	display: grid;
	grid-template-columns: 1fr 180px 32px;
	gap: 8px;
	align-items: center;
	margin-top: 6px;
}

.remove-row-btn {
	height: 34px;
	border: 1px solid var(--theme--border-color, #cbd5e1);
	border-radius: 6px;
	background: transparent;
	cursor: pointer;
	font-size: 18px;
}

.mono {
	font-family: var(--theme--fonts--monospace--font-family, monospace);
}
</style>

<template>
	<div class="test-grid">
		<!-- Left: Request Builder -->
		<div class="panel-card">
			<h3 class="panel-title">Request Builder</h3>

			<div class="form-stack">
				<label class="field">
					<span>Quick-Fill Registered Endpoint</span>
					<select v-model="selectedEndpointId" @change="applySelectedEndpoint">
						<option value="">— Custom Path —</option>
						<option v-for="ep in endpoints" :key="ep.id" :value="ep.id">
							{{ ep.method }} {{ fullEndpointPath(ep) }} ({{ ep.name }})
						</option>
					</select>
				</label>

				<div class="method-path-row">
					<select v-model="reqForm.method" class="method-select">
						<option v-for="m in methods" :key="m" :value="m">{{ m }}</option>
					</select>
					<input v-model="reqForm.path" type="text" class="mono path-input" placeholder="/api/v1/orders/123" />
				</div>

				<label class="field">
					<span>API Key (optional — sent as <code>X-API-Key</code>)</span>
					<input v-model="reqForm.apiKey" type="text" class="mono" placeholder="apim_live_..." />
				</label>

				<label class="checkbox-field">
					<input v-model="reqForm.useAdminSession" type="checkbox" />
					<span>Include current Directus Admin session accountability</span>
				</label>

				<label class="field">
					<span>Query Parameters (JSON)</span>
					<textarea v-model="reqForm.queryJson" rows="3" class="code-area"></textarea>
				</label>

				<label class="field">
					<span>Extra Headers (JSON)</span>
					<textarea v-model="reqForm.headersJson" rows="3" class="code-area"></textarea>
				</label>

				<label class="field">
					<span>Request Body (JSON)</span>
					<textarea v-model="reqForm.bodyJson" rows="6" class="code-area"></textarea>
				</label>

				<v-button :loading="running" @click="sendTest">
					<v-icon name="play_arrow" small />
					Send &amp; Trace Policy Execution
				</v-button>
			</div>
		</div>

		<!-- Right: Response & Azure APIM Policy Trace -->
		<div class="panel-card">
			<h3 class="panel-title">Response &amp; Policy Trace</h3>

			<div v-if="!result" class="empty-state">
				Send a request on the left to inspect the exact HTTP status, headers, filtered/masked output, and step-by-step APIM policy trace.
			</div>

			<template v-else>
				<div class="res-summary">
					<span class="status-pill" :class="statusClass(result.statusCode)">
						HTTP {{ result.statusCode }}
					</span>
					<span class="mono">{{ result.durationMs }}ms total</span>
					<span v-if="result.flowDurationMs !== null" class="mono">({{ result.flowDurationMs }}ms Flow)</span>
					<span v-if="!result.matched" class="warn-chip">Unmatched Route</span>
				</div>

				<div class="sub-tabs">
					<button
						type="button"
						class="sub-tab"
						:class="{ active: viewTab === 'body' }"
						@click="viewTab = 'body'"
					>
						Response Body
					</button>
					<button
						type="button"
						class="sub-tab"
						:class="{ active: viewTab === 'headers' }"
						@click="viewTab = 'headers'"
					>
						Headers ({{ Object.keys(result.headers || {}).length }})
					</button>
					<button
						type="button"
						class="sub-tab"
						:class="{ active: viewTab === 'trace' }"
						@click="viewTab = 'trace'"
					>
						Policy Trace ({{ (result.trace || []).length }})
					</button>
				</div>

				<pre v-if="viewTab === 'body'" class="code-output">{{ formatJson(result.body) }}</pre>

				<pre v-else-if="viewTab === 'headers'" class="code-output">{{ formatJson(result.headers) }}</pre>

				<div v-else class="trace-list">
					<div v-for="(step, idx) in result.trace" :key="idx" class="trace-item" :class="step.status">
						<div class="trace-top">
							<span class="trace-stage mono">{{ step.stage }}</span>
							<span class="trace-status" :class="step.status">{{ step.status }}</span>
							<span class="trace-time mono">{{ step.duration_ms }}ms</span>
						</div>
						<div v-if="step.message" class="trace-msg">{{ step.message }}</div>
						<pre v-if="step.details" class="trace-details">{{ formatJson(step.details) }}</pre>
					</div>
				</div>
			</template>
		</div>
	</div>
</template>

<script setup lang="ts">
import { useApi } from '@directus/extensions-sdk';
import { ref, watch } from 'vue';
import type { HttpMethod } from '../../shared/constants.js';
import type { ApimEndpoint, GatewayExecutionResult } from '../../shared/types.js';
import type { ApiWithCount } from '../module.vue';

const props = defineProps<{
	apis: ApiWithCount[];
	endpoints: ApimEndpoint[];
	preselectedEndpointId: string | null;
}>();

const emit = defineEmits<{
	(e: 'notify', payload: { type: 'success' | 'error' | 'info'; message: string }): void;
}>();

const apiClient = useApi();
const methods: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

const selectedEndpointId = ref<string>(props.preselectedEndpointId || '');
const running = ref(false);
const viewTab = ref<'body' | 'headers' | 'trace'>('trace');
const result = ref<GatewayExecutionResult | null>(null);

const reqForm = ref({
	method: 'GET' as HttpMethod,
	path: '/api/v1/',
	apiKey: '',
	useAdminSession: true,
	queryJson: '{}',
	headersJson: '{}',
	bodyJson: '{}',
});

function fullEndpointPath(ep: ApimEndpoint): string {
	const parent = props.apis.find((a) => a.id === ep.api_id);
	const base = (parent?.base_path ?? '').replace(/\/+$/, '');
	const sub = ep.path === '/' ? '' : ep.path.startsWith('/') ? ep.path : `/${ep.path}`;
	return `${base}${sub}` || '/';
}

function applySelectedEndpoint() {
	const ep = props.endpoints.find((e) => e.id === selectedEndpointId.value);
	if (!ep) return;
	reqForm.value.method = ep.method;
	reqForm.value.path = fullEndpointPath(ep).replace(/:([a-zA-Z0-9_]+)/g, 'sample-$1');
}

watch(
	() => props.preselectedEndpointId,
	(id) => {
		if (id) {
			selectedEndpointId.value = id;
			applySelectedEndpoint();
		}
	},
	{ immediate: true },
);

async function sendTest() {
	let query: Record<string, unknown> = {};
	let headers: Record<string, string> = {};
	let body: unknown = undefined;

	try {
		query = reqForm.value.queryJson.trim() ? JSON.parse(reqForm.value.queryJson) : {};
		headers = reqForm.value.headersJson.trim() ? JSON.parse(reqForm.value.headersJson) : {};
		if (reqForm.value.bodyJson.trim() && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(reqForm.value.method)) {
			body = JSON.parse(reqForm.value.bodyJson);
			if (!headers['content-type'] && !headers['Content-Type']) {
				headers['content-type'] = 'application/json';
			}
		}
	} catch {
		emit('notify', { type: 'error', message: 'Invalid JSON in Query, Headers, or Body.' });
		return;
	}

	if (reqForm.value.apiKey.trim()) {
		headers['x-api-key'] = reqForm.value.apiKey.trim();
	}

	running.value = true;
	try {
		const res = await apiClient.post('/apim-admin/test', {
			method: reqForm.value.method,
			path: reqForm.value.path,
			headers,
			query,
			body,
			use_admin_session: reqForm.value.useAdminSession,
		});
		result.value = res.data?.data ?? null;
	} catch (err: any) {
		const msg = err?.response?.data?.errors?.[0]?.message || err?.message || 'Test request failed.';
		emit('notify', { type: 'error', message: msg });
	} finally {
		running.value = false;
	}
}

function formatJson(val: unknown): string {
	if (typeof val === 'string') return val;
	try {
		return JSON.stringify(val ?? null, null, 2);
	} catch {
		return String(val);
	}
}

function statusClass(code: number): string {
	if (code >= 500) return 'err';
	if (code >= 400) return 'warn';
	if (code >= 200 && code < 300) return 'ok';
	return 'neutral';
}
</script>

<style scoped>
.test-grid {
	display: grid;
	grid-template-columns: 1fr 1fr;
	gap: 20px;
	align-items: start;
}

@media (max-width: 1024px) {
	.test-grid {
		grid-template-columns: 1fr;
	}
}

.panel-card {
	background: var(--theme--background, #fff);
	border: 1px solid var(--theme--border-color-subdued, #e2e8f0);
	border-radius: var(--theme--border-radius, 8px);
	padding: 20px;
}

.panel-title {
	margin: 0 0 14px;
	font-size: 16px;
}

.form-stack {
	display: flex;
	flex-direction: column;
	gap: 12px;
}

.method-path-row {
	display: flex;
	gap: 8px;
}

.method-select {
	width: 110px;
	padding: 8px;
	border-radius: 6px;
	border: 1px solid var(--theme--border-color, #cbd5e1);
	background: var(--theme--background, #fff);
	color: var(--theme--foreground, #111);
	font-weight: 700;
}

.path-input {
	flex: 1;
	padding: 8px 10px;
	border-radius: 6px;
	border: 1px solid var(--theme--border-color, #cbd5e1);
	background: var(--theme--background, #fff);
	color: var(--theme--foreground, #111);
}

.field {
	display: flex;
	flex-direction: column;
	gap: 5px;
	font-size: 13px;
	font-weight: 500;
}

.field input,
.field select,
.field textarea {
	padding: 8px 10px;
	border-radius: 6px;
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

.res-summary {
	display: flex;
	align-items: center;
	gap: 10px;
	margin-bottom: 14px;
}

.status-pill {
	padding: 3px 10px;
	border-radius: 999px;
	font-size: 12px;
	font-weight: 700;
}
.status-pill.ok {
	background: color-mix(in srgb, var(--theme--success, #2ecda7) 20%, transparent);
	color: var(--theme--success, #0f766e);
}
.status-pill.warn {
	background: #fef3c7;
	color: #b45309;
}
.status-pill.err {
	background: #fee2e2;
	color: #b91c1c;
}

.warn-chip {
	font-size: 11px;
	padding: 2px 8px;
	border-radius: 4px;
	background: #fee2e2;
	color: #b91c1c;
}

.sub-tabs {
	display: flex;
	gap: 6px;
	margin-bottom: 12px;
	border-bottom: 1px solid var(--theme--border-color-subdued, #e2e8f0);
}

.sub-tab {
	padding: 8px 12px;
	border: none;
	border-bottom: 2px solid transparent;
	background: transparent;
	cursor: pointer;
	font-size: 13px;
	font-weight: 600;
	color: var(--theme--foreground-subdued, #666);
}

.sub-tab.active {
	color: var(--theme--primary, #6644ff);
	border-bottom-color: var(--theme--primary, #6644ff);
}

.code-output {
	margin: 0;
	padding: 14px;
	border-radius: 6px;
	background: var(--theme--background-subdued, #f8fafc);
	border: 1px solid var(--theme--border-color-subdued, #e2e8f0);
	font-family: var(--theme--fonts--monospace--font-family, monospace);
	font-size: 12px;
	overflow: auto;
	max-height: 520px;
}

.trace-list {
	display: flex;
	flex-direction: column;
	gap: 8px;
	max-height: 540px;
	overflow-y: auto;
}

.trace-item {
	padding: 10px 12px;
	border-radius: 6px;
	border: 1px solid var(--theme--border-color-subdued, #e2e8f0);
	background: var(--theme--background-subdued, #f8fafc);
}

.trace-item.rejected,
.trace-item.error {
	border-color: var(--theme--danger, #e35169);
}

.trace-item.skipped {
	opacity: 0.6;
}

.trace-top {
	display: flex;
	align-items: center;
	gap: 8px;
}

.trace-stage {
	font-weight: 700;
	font-size: 12px;
}

.trace-status {
	font-size: 11px;
	font-weight: 600;
	padding: 1px 6px;
	border-radius: 4px;
	text-transform: uppercase;
	background: #e2e8f0;
}

.trace-status.ok,
.trace-status.hit {
	background: color-mix(in srgb, var(--theme--success, #2ecda7) 20%, transparent);
	color: #0f766e;
}
.trace-status.rejected,
.trace-status.error {
	background: #fee2e2;
	color: #b91c1c;
}

.trace-time {
	margin-left: auto;
	font-size: 11px;
	color: var(--theme--foreground-subdued, #666);
}

.trace-msg {
	font-size: 12px;
	margin-top: 4px;
}

.trace-details {
	margin: 6px 0 0;
	padding: 8px;
	border-radius: 4px;
	background: var(--theme--background, #fff);
	font-family: var(--theme--fonts--monospace--font-family, monospace);
	font-size: 11px;
	overflow: auto;
	max-height: 160px;
}

.empty-state {
	padding: 40px 16px;
	text-align: center;
	color: var(--theme--foreground-subdued, #666);
}

.mono {
	font-family: var(--theme--fonts--monospace--font-family, monospace);
}
</style>

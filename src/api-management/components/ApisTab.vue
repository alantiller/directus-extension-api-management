<template>
	<div class="apis-workspace">
		<!-- Left Pane: APIs -->
		<div class="api-sidebar">
			<div class="pane-header">
				<h3>APIs</h3>
				<v-button x-small @click="openApiModal()">
					<v-icon name="add" x-small />
					New API
				</v-button>
			</div>

			<div v-if="apis.length === 0" class="empty-pane">
				Create your first API group (e.g. <code>/api/v1/orders</code>) to start registering Flow-backed endpoints.
			</div>

			<div v-else class="api-list">
				<div
					v-for="item in apis"
					:key="item.id"
					class="api-card"
					:class="{ selected: selectedApiId === item.id }"
					@click="selectedApiId = item.id"
				>
					<div class="api-card-top">
						<span class="api-name">{{ item.name }}</span>
						<span class="badge" :class="item.status">{{ item.status }}</span>
					</div>
					<div class="api-path mono">{{ item.base_path }}</div>
					<div class="api-meta">
						<span>v{{ item.version }}</span>
						<span>&middot;</span>
						<span>{{ item.endpoint_count ?? 0 }} endpoint(s)</span>
						<span>&middot;</span>
						<span>{{ item.default_auth_mode }}</span>
					</div>
				</div>
			</div>
		</div>

		<!-- Right Pane: Selected API Details & Endpoints -->
		<div class="endpoint-main">
			<div v-if="!selectedApi" class="empty-pane large">
				Select an API on the left or create a new API to register endpoints bound to Directus Flows.
			</div>

			<template v-else>
				<div class="api-detail-header">
					<div>
						<div class="detail-title-row">
							<h2>{{ selectedApi.name }}</h2>
							<span class="badge" :class="selectedApi.status">{{ selectedApi.status }}</span>
							<span class="version-chip">v{{ selectedApi.version }}</span>
						</div>
						<div class="detail-url mono">
							{{ publicUrl }}{{ selectedApi.base_path }}
							<span v-if="selectedApi.expose_openapi" class="openapi-hint">
								&middot; OpenAPI: <code>{{ selectedApi.base_path }}/openapi.json</code>
							</span>
						</div>
						<p v-if="selectedApi.description" class="detail-desc">{{ selectedApi.description }}</p>
					</div>

					<div class="detail-actions">
						<v-button small secondary @click="openApiModal(selectedApi)">Edit API &amp; Global Policies</v-button>
						<v-button small danger secondary @click="deleteApi(selectedApi)">Delete</v-button>
						<v-button small @click="openEndpointDrawer(null)">
							<v-icon name="add" small />
							Add Endpoint
						</v-button>
					</div>
				</div>

				<div v-if="apiEndpoints.length === 0" class="empty-pane">
					No endpoints registered under <code>{{ selectedApi.base_path }}</code> yet. Click <strong>Add Endpoint</strong> to bind a custom route to a Directus Flow.
				</div>

				<div v-else class="endpoint-list">
					<div v-for="ep in apiEndpoints" :key="ep.id" class="endpoint-row">
						<div class="ep-left" @click="openEndpointDrawer(ep)">
							<span class="method-pill" :class="ep.method.toLowerCase()">{{ ep.method }}</span>
							<div class="ep-info">
								<div class="ep-path-line">
									<span class="mono ep-full-path">{{ joinFullPath(selectedApi.base_path, ep.path) }}</span>
									<span class="ep-name">{{ ep.name }}</span>
									<span v-if="ep.status !== 'active'" class="badge inactive">inactive</span>
								</div>
								<div class="ep-tags">
									<span class="tag flow-tag" v-if="ep.mock_policy?.enabled">Mock Response</span>
									<span class="tag flow-tag" v-else-if="ep.flow_id">
										Flow: {{ flowName(ep.flow_id) }} ({{ ep.flow_trigger_type }})
									</span>
									<span class="tag warn-tag" v-else>No Flow Bound</span>

									<span class="tag">Auth: {{ ep.auth_mode || selectedApi.default_auth_mode }}</span>

									<span
										v-if="ep.inbound_policy?.body_filter?.mode && ep.inbound_policy.body_filter.mode !== 'none'"
										class="tag policy-tag"
									>
										In Filter: {{ ep.inbound_policy.body_filter.mode }}
									</span>
									<span v-if="ep.inbound_policy?.validation?.enabled" class="tag policy-tag">Validated</span>
									<span
										v-if="ep.outbound_policy?.body_filter?.mode && ep.outbound_policy.body_filter.mode !== 'none'"
										class="tag policy-tag"
									>
										Out Filter: {{ ep.outbound_policy.body_filter.mode }}
									</span>
									<span v-if="ep.outbound_policy?.mask_fields?.length" class="tag policy-tag">
										PII Mask ({{ ep.outbound_policy.mask_fields.length }})
									</span>
									<span v-if="ep.protect_direct_trigger" class="tag lock-tag">Trigger Locked</span>
									<span v-if="ep.cache_policy?.enabled" class="tag">Cache {{ ep.cache_policy.ttl_seconds }}s</span>
								</div>
							</div>
						</div>

						<div class="ep-actions">
							<a
								v-if="ep.flow_id"
								class="flow-link"
								:href="`/admin/settings/flows/${ep.flow_id}`"
								target="_blank"
								title="Open bound Flow in Directus"
							>
								Open Flow &#8599;
							</a>
							<v-button x-small secondary @click="$emit('test-endpoint', ep.id)">Test</v-button>
							<v-button x-small secondary @click="openEndpointDrawer(ep)">Policies</v-button>
							<v-button x-small danger secondary @click="deleteEndpoint(ep)">Delete</v-button>
						</div>
					</div>
				</div>
			</template>
		</div>

		<!-- Create / Edit API Modal -->
		<div v-if="apiModalOpen" class="modal-backdrop" @click.self="apiModalOpen = false">
			<div class="modal-box">
				<div class="modal-head">
					<h3>{{ editingApiId ? 'Edit API' : 'Create API' }}</h3>
					<button type="button" class="close-btn" @click="apiModalOpen = false">&times;</button>
				</div>

				<div class="modal-body">
					<div class="form-grid">
						<label class="field">
							<span>API Name *</span>
							<input v-model="apiForm.name" type="text" placeholder="Orders API" />
						</label>
						<label class="field">
							<span>Version</span>
							<input v-model="apiForm.version" type="text" placeholder="1.0.0" />
						</label>
						<label class="field full">
							<span>Base Path * (cannot collide with core Directus routes)</span>
							<input v-model="apiForm.base_path" type="text" placeholder="/api/v1/orders" />
						</label>
						<label class="field">
							<span>Status</span>
							<select v-model="apiForm.status">
								<option value="active">Active</option>
								<option value="deprecated">Deprecated</option>
								<option value="inactive">Inactive</option>
							</select>
						</label>
						<label class="field">
							<span>Default Auth Mode</span>
							<select v-model="apiForm.default_auth_mode">
								<option value="none">None (Public)</option>
								<option value="api_key">Subscription API Key</option>
								<option value="directus_token">Directus Bearer Token / Session</option>
								<option value="directus_role">Directus Role Check</option>
								<option value="api_key_or_token">API Key OR Directus Token</option>
								<option value="api_key_and_token">API Key AND Directus Token</option>
							</select>
						</label>
						<label class="field full">
							<span>Description</span>
							<textarea v-model="apiForm.description" rows="2" placeholder="Describe this API group..."></textarea>
						</label>
						<label class="checkbox-field full">
							<input v-model="apiForm.expose_openapi" type="checkbox" />
							<span>Expose public OpenAPI 3.1 JSON at <code>{{ apiForm.base_path || '/api/v1' }}/openapi.json</code></span>
						</label>
						<label class="field full">
							<span>Global Policies JSON (CORS, Rate Limit, IP Filter, Global Strip Fields, Headers)</span>
							<textarea
								v-model="apiForm.globalPoliciesJson"
								rows="8"
								class="code-area"
							></textarea>
						</label>
					</div>
				</div>

				<div class="modal-foot">
					<v-button secondary @click="apiModalOpen = false">Cancel</v-button>
					<v-button :loading="savingApi" @click="saveApi">{{ editingApiId ? 'Save Changes' : 'Create API' }}</v-button>
				</div>
			</div>
		</div>

		<!-- Endpoint Policy Pipeline Editor Drawer -->
		<EndpointEditorDrawer
			v-if="endpointDrawerOpen && selectedApi"
			:api="selectedApi"
			:endpoint="editingEndpoint"
			:flows="flows"
			:roles="roles"
			@close="endpointDrawerOpen = false"
			@saved="onEndpointSaved"
			@notify="$emit('notify', $event)"
		/>
	</div>
</template>

<script setup lang="ts">
import { useApi } from '@directus/extensions-sdk';
import { computed, ref, watch } from 'vue';
import type { ApimEndpoint, AuthMode, DirectusFlowSummary } from '../../shared/types.js';
import type { ApiWithCount, RoleSummary } from '../module.vue';
import EndpointEditorDrawer from './EndpointEditorDrawer.vue';

const props = defineProps<{
	apis: ApiWithCount[];
	endpoints: ApimEndpoint[];
	flows: DirectusFlowSummary[];
	roles: RoleSummary[];
	publicUrl: string;
}>();

const emit = defineEmits<{
	(e: 'refresh'): void;
	(e: 'notify', payload: { type: 'success' | 'error' | 'info'; message: string }): void;
	(e: 'test-endpoint', endpointId: string): void;
}>();

const apiClient = useApi();

const selectedApiId = ref<string | null>(props.apis[0]?.id ?? null);
watch(
	() => props.apis,
	(list) => {
		if (!selectedApiId.value && list.length > 0) {
			selectedApiId.value = list[0]!.id;
		} else if (selectedApiId.value && !list.some((a) => a.id === selectedApiId.value)) {
			selectedApiId.value = list[0]?.id ?? null;
		}
	},
	{ immediate: true },
);

const selectedApi = computed(() => props.apis.find((a) => a.id === selectedApiId.value) ?? null);
const apiEndpoints = computed(() =>
	selectedApi.value ? props.endpoints.filter((e) => e.api_id === selectedApi.value!.id) : [],
);

const apiModalOpen = ref(false);
const editingApiId = ref<string | null>(null);
const savingApi = ref(false);
const apiForm = ref({
	name: '',
	version: '1.0.0',
	base_path: '/api/v1/',
	status: 'active' as 'active' | 'inactive' | 'deprecated',
	default_auth_mode: 'api_key' as AuthMode,
	description: '',
	expose_openapi: true,
	globalPoliciesJson: '{}',
});

const endpointDrawerOpen = ref(false);
const editingEndpoint = ref<ApimEndpoint | null>(null);

function joinFullPath(basePath: string, subPath: string): string {
	const b = basePath.replace(/\/+$/, '');
	const s = subPath === '/' ? '' : subPath.startsWith('/') ? subPath : `/${subPath}`;
	return `${b}${s}` || '/';
}

function flowName(flowId: string): string {
	return props.flows.find((f) => f.id === flowId)?.name ?? flowId.slice(0, 8);
}

function openApiModal(existing?: ApiWithCount) {
	if (existing) {
		editingApiId.value = existing.id;
		apiForm.value = {
			name: existing.name,
			version: existing.version,
			base_path: existing.base_path,
			status: existing.status,
			default_auth_mode: existing.default_auth_mode,
			description: existing.description || '',
			expose_openapi: existing.expose_openapi,
			globalPoliciesJson: JSON.stringify(existing.global_policies ?? {}, null, 2),
		};
	} else {
		editingApiId.value = null;
		apiForm.value = {
			name: '',
			version: '1.0.0',
			base_path: '/api/v1/',
			status: 'active',
			default_auth_mode: 'api_key',
			description: '',
			expose_openapi: true,
			globalPoliciesJson: JSON.stringify(
				{
					cors: { enabled: true, allow_origins: ['*'] },
					outbound_strip_fields: ['**.password', '**.secret'],
				},
				null,
				2,
			),
		};
	}
	apiModalOpen.value = true;
}

async function saveApi() {
	let parsedPolicies: Record<string, unknown> = {};
	try {
		parsedPolicies = apiForm.value.globalPoliciesJson.trim()
			? JSON.parse(apiForm.value.globalPoliciesJson)
			: {};
	} catch {
		emit('notify', { type: 'error', message: 'Global Policies JSON is invalid.' });
		return;
	}

	savingApi.value = true;
	try {
		const payload = {
			name: apiForm.value.name,
			version: apiForm.value.version,
			base_path: apiForm.value.base_path,
			status: apiForm.value.status,
			default_auth_mode: apiForm.value.default_auth_mode,
			description: apiForm.value.description || null,
			expose_openapi: apiForm.value.expose_openapi,
			global_policies: parsedPolicies,
		};

		if (editingApiId.value) {
			await apiClient.patch(`/apim-admin/apis/${editingApiId.value}`, payload);
			emit('notify', { type: 'success', message: `Updated API "${payload.name}".` });
		} else {
			const res = await apiClient.post('/apim-admin/apis', payload);
			if (res.data?.data?.id) selectedApiId.value = res.data.data.id;
			emit('notify', { type: 'success', message: `Created API "${payload.name}".` });
		}
		apiModalOpen.value = false;
		emit('refresh');
	} catch (err: any) {
		const msg = err?.response?.data?.errors?.[0]?.message || err?.message || 'Failed to save API.';
		emit('notify', { type: 'error', message: msg });
	} finally {
		savingApi.value = false;
	}
}

async function deleteApi(target: ApiWithCount) {
	if (!confirm(`Delete API "${target.name}" and all its endpoints?`)) return;
	try {
		await apiClient.delete(`/apim-admin/apis/${target.id}`);
		emit('notify', { type: 'success', message: `Deleted API "${target.name}".` });
		emit('refresh');
	} catch (err: any) {
		emit('notify', { type: 'error', message: err?.message || 'Failed to delete API.' });
	}
}

function openEndpointDrawer(ep: ApimEndpoint | null) {
	editingEndpoint.value = ep;
	endpointDrawerOpen.value = true;
}

function onEndpointSaved() {
	endpointDrawerOpen.value = false;
	emit('refresh');
}

async function deleteEndpoint(ep: ApimEndpoint) {
	if (!confirm(`Delete endpoint "${ep.method} ${ep.path}"?`)) return;
	try {
		await apiClient.delete(`/apim-admin/endpoints/${ep.id}`);
		emit('notify', { type: 'success', message: `Deleted endpoint "${ep.name}".` });
		emit('refresh');
	} catch (err: any) {
		emit('notify', { type: 'error', message: err?.message || 'Failed to delete endpoint.' });
	}
}
</script>

<style scoped>
.apis-workspace {
	display: grid;
	grid-template-columns: 300px 1fr;
	gap: 20px;
	align-items: start;
}

@media (max-width: 960px) {
	.apis-workspace {
		grid-template-columns: 1fr;
	}
}

.api-sidebar,
.endpoint-main {
	background: var(--theme--background, #fff);
	border: 1px solid var(--theme--border-color-subdued, #e2e8f0);
	border-radius: var(--theme--border-radius, 8px);
	padding: 16px;
}

.pane-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	margin-bottom: 12px;
}

.pane-header h3 {
	margin: 0;
	font-size: 15px;
	font-weight: 600;
}

.api-list {
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.api-card {
	padding: 12px;
	border-radius: var(--theme--border-radius, 6px);
	border: 1px solid var(--theme--border-color-subdued, #e2e8f0);
	cursor: pointer;
	transition: border-color 0.15s ease, background-color 0.15s ease;
}

.api-card:hover {
	border-color: var(--theme--primary, #6644ff);
}

.api-card.selected {
	border-color: var(--theme--primary, #6644ff);
	background: var(--theme--primary-background, rgba(102, 68, 255, 0.08));
}

.api-card-top {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
}

.api-name {
	font-weight: 600;
	font-size: 14px;
}

.api-path {
	font-size: 12px;
	color: var(--theme--primary, #6644ff);
	margin-top: 4px;
}

.api-meta {
	display: flex;
	gap: 6px;
	font-size: 11px;
	color: var(--theme--foreground-subdued, #666);
	margin-top: 6px;
}

.api-detail-header {
	display: flex;
	flex-wrap: wrap;
	align-items: flex-start;
	justify-content: space-between;
	gap: 16px;
	padding-bottom: 16px;
	margin-bottom: 16px;
	border-bottom: 1px solid var(--theme--border-color-subdued, #e2e8f0);
}

.detail-title-row {
	display: flex;
	align-items: center;
	gap: 8px;
}

.detail-title-row h2 {
	margin: 0;
	font-size: 20px;
}

.detail-url {
	font-size: 12px;
	color: var(--theme--foreground-subdued, #666);
	margin-top: 4px;
}

.detail-desc {
	margin: 8px 0 0;
	font-size: 13px;
	color: var(--theme--foreground-subdued, #555);
}

.detail-actions {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
}

.endpoint-list {
	display: flex;
	flex-direction: column;
	gap: 10px;
}

.endpoint-row {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
	gap: 12px;
	padding: 12px 14px;
	border: 1px solid var(--theme--border-color-subdued, #e2e8f0);
	border-radius: var(--theme--border-radius, 6px);
	background: var(--theme--background-subdued, #fafbfc);
}

.ep-left {
	display: flex;
	align-items: flex-start;
	gap: 12px;
	flex: 1;
	cursor: pointer;
}

.ep-path-line {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px;
}

.ep-full-path {
	font-weight: 600;
	font-size: 13px;
}

.ep-name {
	font-size: 13px;
	color: var(--theme--foreground-subdued, #555);
}

.ep-tags {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
	margin-top: 6px;
}

.tag {
	font-size: 11px;
	padding: 2px 7px;
	border-radius: 4px;
	background: var(--theme--background-normal, #edf2f7);
	color: var(--theme--foreground-subdued, #444);
}

.flow-tag {
	background: color-mix(in srgb, var(--theme--primary, #6644ff) 14%, transparent);
	color: var(--theme--primary, #6644ff);
	font-weight: 600;
}

.policy-tag {
	background: color-mix(in srgb, var(--theme--success, #2ecda7) 16%, transparent);
	color: var(--theme--success, #0f766e);
}

.lock-tag {
	background: #fef3c7;
	color: #92400e;
}

.warn-tag {
	background: #fee2e2;
	color: #b91c1c;
}

.ep-actions {
	display: flex;
	align-items: center;
	gap: 6px;
}

.flow-link {
	font-size: 12px;
	color: var(--theme--primary, #6644ff);
	text-decoration: none;
	margin-right: 4px;
}

.badge {
	font-size: 11px;
	font-weight: 600;
	padding: 2px 7px;
	border-radius: 999px;
	text-transform: uppercase;
}
.badge.active {
	background: color-mix(in srgb, var(--theme--success, #2ecda7) 18%, transparent);
	color: var(--theme--success, #0f766e);
}
.badge.deprecated {
	background: #fef3c7;
	color: #b45309;
}
.badge.inactive {
	background: #e2e8f0;
	color: #475569;
}

.version-chip {
	font-size: 11px;
	padding: 2px 7px;
	border-radius: 4px;
	background: var(--theme--background-normal, #eee);
}

.method-pill {
	display: inline-block;
	min-width: 60px;
	text-align: center;
	padding: 4px 8px;
	border-radius: 4px;
	font-size: 11px;
	font-weight: 700;
}
.method-pill.get {
	background: #dbeafe;
	color: #1d4ed8;
}
.method-pill.post {
	background: #dcfce7;
	color: #15803d;
}
.method-pill.put {
	background: #fef3c7;
	color: #b45309;
}
.method-pill.patch {
	background: #f3e8ff;
	color: #7e22ce;
}
.method-pill.delete {
	background: #fee2e2;
	color: #b91c1c;
}

.empty-pane {
	padding: 24px 12px;
	text-align: center;
	color: var(--theme--foreground-subdued, #666);
	font-size: 13px;
}

.empty-pane.large {
	padding: 64px 20px;
}

.mono {
	font-family: var(--theme--fonts--monospace--font-family, monospace);
}

.modal-backdrop {
	position: fixed;
	inset: 0;
	background: rgba(0, 0, 0, 0.5);
	display: flex;
	align-items: center;
	justify-content: center;
	z-index: 600;
	padding: 20px;
}

.modal-box {
	width: 100%;
	max-width: 660px;
	max-height: 90vh;
	display: flex;
	flex-direction: column;
	background: var(--theme--background, #fff);
	border-radius: var(--theme--border-radius, 8px);
	box-shadow: 0 20px 60px rgba(0, 0, 0, 0.25);
	overflow: hidden;
}

.modal-head {
	display: flex;
	align-items: center;
	justify-content: space-between;
	padding: 16px 20px;
	border-bottom: 1px solid var(--theme--border-color-subdued, #e2e8f0);
}

.modal-head h3 {
	margin: 0;
}

.close-btn {
	border: none;
	background: transparent;
	font-size: 24px;
	cursor: pointer;
	color: var(--theme--foreground-subdued, #666);
}

.modal-body {
	padding: 20px;
	overflow-y: auto;
}

.modal-foot {
	display: flex;
	justify-content: flex-end;
	gap: 8px;
	padding: 14px 20px;
	border-top: 1px solid var(--theme--border-color-subdued, #e2e8f0);
}

.form-grid {
	display: grid;
	grid-template-columns: 1fr 1fr;
	gap: 14px;
}

.field {
	display: flex;
	flex-direction: column;
	gap: 6px;
	font-size: 13px;
	font-weight: 500;
}

.field.full,
.checkbox-field.full {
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
</style>

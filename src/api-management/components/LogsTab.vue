<template>
	<div class="logs-page">
		<div class="filters-bar">
			<select v-model="filters.api_id" @change="loadLogs">
				<option value="">All APIs</option>
				<option v-for="a in apis" :key="a.id" :value="a.id">{{ a.name }}</option>
			</select>
			<select v-model="filters.method" @change="loadLogs">
				<option value="">All Methods</option>
				<option v-for="m in ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']" :key="m" :value="m">{{ m }}</option>
			</select>
			<select v-model="filters.statusClass" @change="loadLogs">
				<option value="">All Statuses</option>
				<option value="2xx">2xx Success</option>
				<option value="4xx">4xx Client Error</option>
				<option value="5xx">5xx Server Error</option>
			</select>
			<input
				v-model="filters.search"
				type="text"
				placeholder="Search path, request ID, error..."
				@keyup.enter="loadLogs"
			/>
			<v-button small secondary :loading="loading" @click="loadLogs">Refresh</v-button>
			<v-button small danger secondary @click="clearLogs">Clear Logs</v-button>
		</div>

		<div class="panel-card">
			<div v-if="logs.length === 0" class="empty-state">No log entries match your current filter.</div>

			<table v-else class="apim-table">
				<thead>
					<tr>
						<th>Timestamp</th>
						<th>Method</th>
						<th>Path</th>
						<th>Status</th>
						<th>Total / Flow</th>
						<th>IP</th>
						<th>Error</th>
						<th></th>
					</tr>
				</thead>
				<tbody>
					<tr v-for="log in logs" :key="log.id" class="log-row" @click="selectedLog = log">
						<td class="mono">{{ formatTime(log.date_created) }}</td>
						<td>
							<span class="method-pill" :class="log.method.toLowerCase()">{{ log.method }}</span>
						</td>
						<td class="mono">{{ log.path }}</td>
						<td>
							<span class="status-pill" :class="statusClass(log.status_code)">{{ log.status_code }}</span>
						</td>
						<td class="mono">
							{{ log.duration_ms }}ms
							<span v-if="log.flow_duration_ms !== null" class="muted">({{ log.flow_duration_ms }}ms)</span>
						</td>
						<td class="mono">{{ log.client_ip || '—' }}</td>
						<td class="err-cell">{{ log.error_message || '—' }}</td>
						<td><v-button x-small secondary>Inspect</v-button></td>
					</tr>
				</tbody>
			</table>
		</div>

		<!-- Log Detail Modal -->
		<div v-if="selectedLog" class="modal-backdrop" @click.self="selectedLog = null">
			<div class="modal-box">
				<div class="modal-head">
					<div>
						<h3>Request {{ selectedLog.method }} {{ selectedLog.path }}</h3>
						<div class="mono muted">Request ID: {{ selectedLog.request_id }}</div>
					</div>
					<button type="button" class="close-btn" @click="selectedLog = null">&times;</button>
				</div>
				<div class="modal-body">
					<div class="meta-grid">
						<div><strong>Status:</strong> {{ selectedLog.status_code }}</div>
						<div><strong>Duration:</strong> {{ selectedLog.duration_ms }}ms</div>
						<div><strong>Flow Duration:</strong> {{ selectedLog.flow_duration_ms ?? '—' }}ms</div>
						<div><strong>Cache Hit:</strong> {{ selectedLog.cache_hit ? 'Yes' : 'No' }}</div>
						<div><strong>Client IP:</strong> {{ selectedLog.client_ip || '—' }}</div>
						<div><strong>Flow ID:</strong> <span class="mono">{{ selectedLog.flow_id || '—' }}</span></div>
					</div>

					<div v-if="selectedLog.error_message" class="err-box">{{ selectedLog.error_message }}</div>

					<h4 v-if="selectedLog.trace?.length">Policy Execution Trace</h4>
					<div v-if="selectedLog.trace?.length" class="trace-list">
						<div v-for="(s, idx) in selectedLog.trace" :key="idx" class="trace-line">
							<span class="mono strong">{{ s.stage }}</span>
							<span class="badge">{{ s.status }}</span>
							<span class="muted">{{ s.message || '' }}</span>
							<span class="mono right">{{ s.duration_ms }}ms</span>
						</div>
					</div>

					<template v-if="selectedLog.request_summary">
						<h4>Request Summary (Redacted)</h4>
						<pre class="code-box">{{ JSON.stringify(selectedLog.request_summary, null, 2) }}</pre>
					</template>

					<template v-if="selectedLog.response_summary">
						<h4>Response Summary</h4>
						<pre class="code-box">{{ JSON.stringify(selectedLog.response_summary, null, 2) }}</pre>
					</template>
				</div>
			</div>
		</div>
	</div>
</template>

<script setup lang="ts">
import { useApi } from '@directus/extensions-sdk';
import { onMounted, ref } from 'vue';
import type { ApimEndpoint, ApimLog } from '../../shared/types.js';
import type { ApiWithCount } from '../module.vue';

defineProps<{
	apis: ApiWithCount[];
	endpoints: ApimEndpoint[];
}>();

const emit = defineEmits<{
	(e: 'notify', payload: { type: 'success' | 'error' | 'info'; message: string }): void;
}>();

const apiClient = useApi();
const loading = ref(false);
const logs = ref<ApimLog[]>([]);
const selectedLog = ref<ApimLog | null>(null);

const filters = ref({
	api_id: '',
	method: '',
	statusClass: '',
	search: '',
});

async function loadLogs() {
	loading.value = true;
	try {
		const params: Record<string, string | number> = { limit: 100 };
		if (filters.value.api_id) params['api_id'] = filters.value.api_id;
		if (filters.value.method) params['method'] = filters.value.method;
		if (filters.value.search.trim()) params['search'] = filters.value.search.trim();
		if (filters.value.statusClass === '2xx') {
			params['status_min'] = 200;
			params['status_max'] = 299;
		} else if (filters.value.statusClass === '4xx') {
			params['status_min'] = 400;
			params['status_max'] = 499;
		} else if (filters.value.statusClass === '5xx') {
			params['status_min'] = 500;
			params['status_max'] = 599;
		}

		const res = await apiClient.get('/apim-admin/logs', { params });
		logs.value = res.data?.data ?? [];
	} catch (err: any) {
		emit('notify', { type: 'error', message: err?.message || 'Failed to load logs.' });
	} finally {
		loading.value = false;
	}
}

async function clearLogs() {
	if (!confirm('Clear all API Management request logs?')) return;
	try {
		await apiClient.delete('/apim-admin/logs');
		logs.value = [];
		emit('notify', { type: 'success', message: 'Cleared all API Management logs.' });
	} catch (err: any) {
		emit('notify', { type: 'error', message: err?.message || 'Failed to clear logs.' });
	}
}

function formatTime(iso: string): string {
	try {
		return new Date(iso).toLocaleString();
	} catch {
		return iso;
	}
}

function statusClass(code: number): string {
	if (code >= 500) return 'err';
	if (code >= 400) return 'warn';
	if (code >= 200 && code < 300) return 'ok';
	return 'neutral';
}

onMounted(() => {
	loadLogs();
});
</script>

<style scoped>
.logs-page {
	display: flex;
	flex-direction: column;
	gap: 14px;
}

.filters-bar {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
	align-items: center;
}

.filters-bar select,
.filters-bar input {
	padding: 8px 10px;
	border-radius: 6px;
	border: 1px solid var(--theme--border-color, #cbd5e1);
	background: var(--theme--background, #fff);
	color: var(--theme--foreground, #111);
	font-size: 13px;
}

.filters-bar input {
	flex: 1;
	min-width: 200px;
}

.panel-card {
	background: var(--theme--background, #fff);
	border: 1px solid var(--theme--border-color-subdued, #e2e8f0);
	border-radius: 8px;
	padding: 16px;
	overflow-x: auto;
}

.apim-table {
	width: 100%;
	border-collapse: collapse;
	font-size: 13px;
}

.apim-table th {
	text-align: left;
	padding: 8px 10px;
	border-bottom: 1px solid var(--theme--border-color-subdued, #e2e8f0);
	color: var(--theme--foreground-subdued, #666);
}

.apim-table td {
	padding: 10px;
	border-bottom: 1px solid var(--theme--border-color-subdued, #f1f5f9);
}

.log-row {
	cursor: pointer;
}
.log-row:hover {
	background: var(--theme--background-subdued, #f8fafc);
}

.err-cell {
	max-width: 240px;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	color: var(--theme--danger, #dc2626);
}

.mono {
	font-family: var(--theme--fonts--monospace--font-family, monospace);
	font-size: 12px;
}
.muted {
	color: var(--theme--foreground-subdued, #666);
	font-size: 12px;
}
.strong {
	font-weight: 600;
}

.method-pill {
	display: inline-block;
	padding: 2px 7px;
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

.status-pill {
	padding: 2px 8px;
	border-radius: 999px;
	font-size: 11px;
	font-weight: 700;
}
.status-pill.ok {
	background: color-mix(in srgb, var(--theme--success, #2ecda7) 20%, transparent);
	color: #0f766e;
}
.status-pill.warn {
	background: #fef3c7;
	color: #b45309;
}
.status-pill.err {
	background: #fee2e2;
	color: #b91c1c;
}

.empty-state {
	padding: 28px;
	text-align: center;
	color: var(--theme--foreground-subdued, #666);
}

.modal-backdrop {
	position: fixed;
	inset: 0;
	background: rgba(0, 0, 0, 0.5);
	display: flex;
	align-items: center;
	justify-content: center;
	z-index: 650;
	padding: 20px;
}

.modal-box {
	width: 100%;
	max-width: 720px;
	max-height: 88vh;
	display: flex;
	flex-direction: column;
	background: var(--theme--background, #fff);
	border-radius: 8px;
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
}

.modal-body {
	padding: 20px;
	overflow-y: auto;
}

.meta-grid {
	display: grid;
	grid-template-columns: repeat(3, 1fr);
	gap: 10px;
	margin-bottom: 16px;
	font-size: 13px;
}

.err-box {
	padding: 10px 12px;
	border-radius: 6px;
	background: #fee2e2;
	color: #991b1b;
	margin-bottom: 14px;
	font-size: 13px;
}

.trace-list {
	display: flex;
	flex-direction: column;
	gap: 6px;
	margin-bottom: 16px;
}

.trace-line {
	display: flex;
	align-items: center;
	gap: 8px;
	padding: 6px 10px;
	border-radius: 4px;
	background: var(--theme--background-subdued, #f8fafc);
	font-size: 12px;
}

.badge {
	padding: 1px 6px;
	border-radius: 4px;
	background: #e2e8f0;
	font-size: 10px;
	font-weight: 700;
	text-transform: uppercase;
}

.right {
	margin-left: auto;
}

.code-box {
	padding: 12px;
	border-radius: 6px;
	background: var(--theme--background-subdued, #f8fafc);
	font-family: var(--theme--fonts--monospace--font-family, monospace);
	font-size: 12px;
	overflow: auto;
	max-height: 220px;
}
</style>

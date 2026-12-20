<template>
	<div class="overview-grid">
		<!-- Engine Status Bar -->
		<div class="status-card">
			<div class="status-left">
				<span
					class="status-dot"
					:class="overview?.engine.direct_flow_manager ? 'online' : 'warn'"
				></span>
				<div>
					<div class="status-title">
						Flow Execution Engine:
						<strong>
							{{
								overview?.engine.direct_flow_manager
									? 'Direct FlowManager (In-Process)'
									: 'Webhook HTTP Loopback Mode'
							}}
						</strong>
					</div>
					<div class="status-subtitle">
						Supported Flow Triggers:
						<code>{{ (overview?.engine.supported_triggers || ['operation', 'webhook']).join(', ') }}</code>
						&middot; Gateway Base URL: <code>{{ overview?.public_url || 'http://localhost:8055' }}</code>
					</div>
				</div>
			</div>
			<div class="status-actions">
				<v-button small secondary @click="$emit('navigate', 'apis')">Manage APIs</v-button>
				<v-button small @click="$emit('navigate', 'test')">Open Test Console</v-button>
			</div>
		</div>

		<!-- KPI Cards -->
		<div class="kpi-row">
			<div class="kpi-card">
				<div class="kpi-label">Registered APIs</div>
				<div class="kpi-value">{{ overview?.counts.active_apis ?? 0 }}</div>
				<div class="kpi-sub">{{ overview?.counts.apis ?? 0 }} total configured</div>
			</div>
			<div class="kpi-card">
				<div class="kpi-label">Active Endpoints</div>
				<div class="kpi-value">{{ overview?.counts.active_endpoints ?? 0 }}</div>
				<div class="kpi-sub">{{ overview?.counts.compatible_flows ?? 0 }} bindable Flows</div>
			</div>
			<div class="kpi-card">
				<div class="kpi-label">Active API Keys</div>
				<div class="kpi-value">{{ overview?.counts.active_subscriptions ?? 0 }}</div>
				<div class="kpi-sub">{{ overview?.counts.subscriptions ?? 0 }} total subscriptions</div>
			</div>
			<div class="kpi-card">
				<div class="kpi-label">Requests (24h)</div>
				<div class="kpi-value">{{ overview?.stats_24h.requests_24h ?? 0 }}</div>
				<div class="kpi-sub">
					{{ overview?.stats_24h.errors_24h ?? 0 }} errors &middot;
					{{ overview?.stats_24h.avg_duration_ms ?? 0 }}ms avg
				</div>
			</div>
		</div>

		<!-- Azure APIM Pipeline Architecture Diagram -->
		<div class="panel-card">
			<h3 class="panel-title">Request Processing Pipeline (Azure APIM Pattern)</h3>
			<div class="pipeline-flow">
				<div class="pipe-stage">
					<div class="pipe-num">1</div>
					<div class="pipe-name">Frontend</div>
					<div class="pipe-desc">Custom REST path, CORS, IP Filter, API Key / JWT / HMAC Auth, Rate Limit</div>
				</div>
				<div class="pipe-arrow">&rarr;</div>
				<div class="pipe-stage">
					<div class="pipe-num">2</div>
					<div class="pipe-name">Inbound Policies</div>
					<div class="pipe-desc">Schema Validation, Input Allow/Deny Filter, Reject Rules, Payload Transform</div>
				</div>
				<div class="pipe-arrow">&rarr;</div>
				<div class="pipe-stage highlight">
					<div class="pipe-num">3</div>
					<div class="pipe-name">Directus Flow</div>
					<div class="pipe-desc">Private "Another Flow" or Locked Webhook + APIM HTTP Response Operation</div>
				</div>
				<div class="pipe-arrow">&rarr;</div>
				<div class="pipe-stage">
					<div class="pipe-num">4</div>
					<div class="pipe-name">Outbound Policies</div>
					<div class="pipe-desc">Field Filter, PII Masking, Response Reshape/Wrap, Status Mapping &amp; Cache</div>
				</div>
			</div>
		</div>

		<!-- Recent Calls -->
		<div class="panel-card">
			<div class="panel-header">
				<h3 class="panel-title">Recent Gateway Requests</h3>
				<v-button small secondary @click="$emit('navigate', 'logs')">View All Logs</v-button>
			</div>

			<div v-if="!overview?.recent_logs?.length" class="empty-state">
				No gateway requests logged yet. Create an API &amp; Endpoint, then test it in the Test &amp; Trace Console.
			</div>

			<table v-else class="apim-table">
				<thead>
					<tr>
						<th>Time</th>
						<th>Method</th>
						<th>Path</th>
						<th>Status</th>
						<th>Duration</th>
						<th>Cache</th>
					</tr>
				</thead>
				<tbody>
					<tr v-for="log in overview.recent_logs" :key="String(log.id)">
						<td class="mono">{{ formatTime(String(log.date_created)) }}</td>
						<td>
							<span class="method-pill" :class="String(log.method).toLowerCase()">{{ log.method }}</span>
						</td>
						<td class="mono">{{ log.path }}</td>
						<td>
							<span class="status-pill" :class="statusClass(Number(log.status_code))">
								{{ log.status_code }}
							</span>
						</td>
						<td class="mono">{{ log.duration_ms }}ms</td>
						<td>{{ log.cache_hit ? 'HIT' : '—' }}</td>
					</tr>
				</tbody>
			</table>
		</div>
	</div>
</template>

<script setup lang="ts">
import type { ApimEndpoint } from '../../shared/types.js';
import type { ApiWithCount, OverviewPayload } from '../module.vue';

defineProps<{
	overview: OverviewPayload | null;
	apis: ApiWithCount[];
	endpoints: ApimEndpoint[];
	loading: boolean;
}>();

defineEmits<{
	(e: 'navigate', section: string): void;
	(e: 'refresh'): void;
}>();

function formatTime(iso: string): string {
	try {
		return new Date(iso).toLocaleTimeString();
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
</script>

<style scoped>
.overview-grid {
	display: flex;
	flex-direction: column;
	gap: 20px;
}

.status-card {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
	gap: 16px;
	padding: 16px 20px;
	border-radius: var(--theme--border-radius, 8px);
	background: var(--theme--background-subdued, #f5f7fa);
	border: 1px solid var(--theme--border-color-subdued, #e2e8f0);
}

.status-left {
	display: flex;
	align-items: center;
	gap: 14px;
}

.status-dot {
	width: 12px;
	height: 12px;
	border-radius: 50%;
	flex-shrink: 0;
}

.status-dot.online {
	background: var(--theme--success, #2ecda7);
	box-shadow: 0 0 0 4px color-mix(in srgb, var(--theme--success, #2ecda7) 25%, transparent);
}

.status-dot.warn {
	background: var(--theme--warning, #ffa439);
	box-shadow: 0 0 0 4px color-mix(in srgb, var(--theme--warning, #ffa439) 25%, transparent);
}

.status-title {
	font-size: 14px;
	color: var(--theme--foreground, #111);
}

.status-subtitle {
	font-size: 12px;
	color: var(--theme--foreground-subdued, #666);
	margin-top: 2px;
}

.status-actions {
	display: flex;
	gap: 8px;
}

.kpi-row {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
	gap: 16px;
}

.kpi-card {
	padding: 18px 20px;
	border-radius: var(--theme--border-radius, 8px);
	background: var(--theme--background, #fff);
	border: 1px solid var(--theme--border-color-subdued, #e2e8f0);
}

.kpi-label {
	font-size: 12px;
	text-transform: uppercase;
	letter-spacing: 0.04em;
	color: var(--theme--foreground-subdued, #666);
	font-weight: 600;
}

.kpi-value {
	font-size: 30px;
	font-weight: 700;
	margin: 6px 0 4px;
	color: var(--theme--foreground, #111);
}

.kpi-sub {
	font-size: 12px;
	color: var(--theme--foreground-subdued, #666);
}

.panel-card {
	padding: 20px;
	border-radius: var(--theme--border-radius, 8px);
	background: var(--theme--background, #fff);
	border: 1px solid var(--theme--border-color-subdued, #e2e8f0);
}

.panel-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	margin-bottom: 14px;
}

.panel-title {
	margin: 0 0 14px;
	font-size: 16px;
	font-weight: 600;
}

.panel-header .panel-title {
	margin-bottom: 0;
}

.pipeline-flow {
	display: flex;
	align-items: stretch;
	gap: 10px;
	overflow-x: auto;
	padding-bottom: 4px;
}

.pipe-stage {
	flex: 1;
	min-width: 170px;
	padding: 14px;
	border-radius: var(--theme--border-radius, 8px);
	background: var(--theme--background-subdued, #f8fafc);
	border: 1px solid var(--theme--border-color-subdued, #e2e8f0);
}

.pipe-stage.highlight {
	border-color: var(--theme--primary, #6644ff);
	background: var(--theme--primary-background, rgba(102, 68, 255, 0.08));
}

.pipe-num {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 22px;
	height: 22px;
	border-radius: 50%;
	background: var(--theme--primary, #6644ff);
	color: #fff;
	font-size: 12px;
	font-weight: 700;
	margin-bottom: 8px;
}

.pipe-name {
	font-weight: 600;
	font-size: 14px;
	margin-bottom: 4px;
}

.pipe-desc {
	font-size: 12px;
	line-height: 1.45;
	color: var(--theme--foreground-subdued, #666);
}

.pipe-arrow {
	display: flex;
	align-items: center;
	font-size: 18px;
	color: var(--theme--foreground-subdued, #999);
	font-weight: 700;
}

.empty-state {
	padding: 28px;
	text-align: center;
	color: var(--theme--foreground-subdued, #666);
	font-size: 14px;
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
	font-weight: 600;
}

.apim-table td {
	padding: 10px;
	border-bottom: 1px solid var(--theme--border-color-subdued, #f1f5f9);
}

.mono {
	font-family: var(--theme--fonts--monospace--font-family, monospace);
	font-size: 12px;
}

.method-pill {
	display: inline-block;
	padding: 2px 8px;
	border-radius: 4px;
	font-size: 11px;
	font-weight: 700;
	letter-spacing: 0.03em;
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
	display: inline-block;
	padding: 2px 8px;
	border-radius: 999px;
	font-size: 11px;
	font-weight: 700;
}

.status-pill.ok {
	background: color-mix(in srgb, var(--theme--success, #2ecda7) 20%, transparent);
	color: var(--theme--success, #0d9488);
}
.status-pill.warn {
	background: color-mix(in srgb, var(--theme--warning, #ffa439) 22%, transparent);
	color: var(--theme--warning, #d97706);
}
.status-pill.err {
	background: color-mix(in srgb, var(--theme--danger, #e35169) 20%, transparent);
	color: var(--theme--danger, #dc2626);
}
</style>

<template>
	<div class="subs-page">
		<div class="top-bar">
			<div>
				<h3>Consumer API Keys &amp; Subscriptions</h3>
				<p class="subtitle">
					Pass keys via <code>X-API-Key</code> or Azure-compatible <code>Ocp-Apim-Subscription-Key</code> header. Keys are stored as salted/SHA-256 hashes and shown only once.
				</p>
			</div>
			<v-button @click="createModalOpen = true">
				<v-icon name="add" small />
				Generate API Key
			</v-button>
		</div>

		<!-- One-time Secret Reveal Box -->
		<div v-if="revealedKey" class="secret-reveal">
			<div>
				<div class="secret-title">Copy your new API Key now — it will never be shown again!</div>
				<code class="secret-value">{{ revealedKey }}</code>
			</div>
			<div class="secret-actions">
				<v-button small @click="copyKey(revealedKey)">Copy Key</v-button>
				<v-button small secondary @click="revealedKey = ''">Dismiss</v-button>
			</div>
		</div>

		<div class="panel-card">
			<div v-if="subscriptions.length === 0" class="empty-state">
				No API subscriptions created yet. Generate an API key to secure your endpoints.
			</div>

			<table v-else class="apim-table">
				<thead>
					<tr>
						<th>Name</th>
						<th>Key Prefix</th>
						<th>Status</th>
						<th>API Scope</th>
						<th>Monthly Quota</th>
						<th>Usage</th>
						<th>Last Used</th>
						<th>Actions</th>
					</tr>
				</thead>
				<tbody>
					<tr v-for="sub in subscriptions" :key="sub.id">
						<td>
							<div class="strong">{{ sub.name }}</div>
							<div v-if="sub.description" class="muted">{{ sub.description }}</div>
						</td>
						<td class="mono">{{ sub.key_prefix }}</td>
						<td>
							<span class="badge" :class="sub.status">{{ sub.status }}</span>
						</td>
						<td>{{ formatScope(sub.api_ids) }}</td>
						<td class="mono">{{ sub.monthly_quota ?? 'Unlimited' }}</td>
						<td class="mono">{{ sub.usage_count }}</td>
						<td class="mono">{{ sub.last_used_at ? formatDate(sub.last_used_at) : 'Never' }}</td>
						<td>
							<div class="row-actions">
								<v-button x-small secondary @click="toggleStatus(sub)">
									{{ sub.status === 'active' ? 'Suspend' : 'Activate' }}
								</v-button>
								<v-button x-small secondary @click="rotateKey(sub)">Rotate</v-button>
								<v-button x-small danger secondary @click="deleteSub(sub)">Delete</v-button>
							</div>
						</td>
					</tr>
				</tbody>
			</table>
		</div>

		<!-- Create Subscription Modal -->
		<div v-if="createModalOpen" class="modal-backdrop" @click.self="createModalOpen = false">
			<div class="modal-box">
				<div class="modal-head">
					<h3>Create API Subscription Key</h3>
					<button type="button" class="close-btn" @click="createModalOpen = false">&times;</button>
				</div>
				<div class="modal-body">
					<div class="form-grid">
						<label class="field full">
							<span>Subscription Name *</span>
							<input v-model="subForm.name" type="text" placeholder="Partner Mobile App" />
						</label>
						<label class="field full">
							<span>Description</span>
							<input v-model="subForm.description" type="text" placeholder="Production integration key" />
						</label>
						<div class="field full">
							<span>Allowed APIs (leave unchecked to allow all APIs)</span>
							<div class="api-checks">
								<label v-for="a in apis" :key="a.id" class="checkbox-inline">
									<input
										type="checkbox"
										:checked="subForm.api_ids.includes(a.id)"
										@change="toggleApiScope(a.id)"
									/>
									<span>{{ a.name }} (<code>{{ a.base_path }}</code>)</span>
								</label>
							</div>
						</div>
						<label class="field">
							<span>Monthly Request Quota (optional)</span>
							<input v-model="subForm.monthly_quota" type="number" min="1" placeholder="10000" />
						</label>
						<label class="field">
							<span>Expires At (optional ISO date)</span>
							<input v-model="subForm.expires_at" type="datetime-local" />
						</label>
						<label class="field full">
							<span>IP Allowlist (comma-separated, optional)</span>
							<input v-model="subForm.ip_allowlist" type="text" placeholder="203.0.113.10, 10.0.0.*" />
						</label>
					</div>
				</div>
				<div class="modal-foot">
					<v-button secondary @click="createModalOpen = false">Cancel</v-button>
					<v-button :loading="creating" @click="createSub">Generate Key</v-button>
				</div>
			</div>
		</div>
	</div>
</template>

<script setup lang="ts">
import { useApi } from '@directus/extensions-sdk';
import { ref } from 'vue';
import type { PublicApimSubscription } from '../../shared/types.js';
import type { ApiWithCount } from '../module.vue';

const props = defineProps<{
	subscriptions: PublicApimSubscription[];
	apis: ApiWithCount[];
}>();

const emit = defineEmits<{
	(e: 'refresh'): void;
	(e: 'notify', payload: { type: 'success' | 'error' | 'info'; message: string }): void;
}>();

const apiClient = useApi();
const createModalOpen = ref(false);
const creating = ref(false);
const revealedKey = ref('');

const subForm = ref({
	name: '',
	description: '',
	api_ids: [] as string[],
	monthly_quota: '' as string | number,
	expires_at: '',
	ip_allowlist: '',
});

function formatScope(apiIds: string[]): string {
	if (!apiIds || apiIds.length === 0) return 'All APIs';
	return apiIds
		.map((id) => props.apis.find((a) => a.id === id)?.name ?? id.slice(0, 8))
		.join(', ');
}

function formatDate(iso: string): string {
	try {
		return new Date(iso).toLocaleString();
	} catch {
		return iso;
	}
}

function toggleApiScope(id: string) {
	const idx = subForm.value.api_ids.indexOf(id);
	if (idx >= 0) subForm.value.api_ids.splice(idx, 1);
	else subForm.value.api_ids.push(id);
}

async function createSub() {
	creating.value = true;
	try {
		const payload = {
			name: subForm.value.name,
			description: subForm.value.description || null,
			api_ids: subForm.value.api_ids,
			monthly_quota: subForm.value.monthly_quota ? Number(subForm.value.monthly_quota) : null,
			expires_at: subForm.value.expires_at ? new Date(subForm.value.expires_at).toISOString() : null,
			ip_allowlist: subForm.value.ip_allowlist
				.split(',')
				.map((s) => s.trim())
				.filter(Boolean),
		};

		const res = await apiClient.post('/apim-admin/subscriptions', payload);
		revealedKey.value = res.data?.data?.raw_key || '';
		createModalOpen.value = false;
		subForm.value = { name: '', description: '', api_ids: [], monthly_quota: '', expires_at: '', ip_allowlist: '' };
		emit('notify', { type: 'success', message: `Generated API key for "${payload.name}".` });
		emit('refresh');
	} catch (err: any) {
		const msg = err?.response?.data?.errors?.[0]?.message || err?.message || 'Failed to create subscription.';
		emit('notify', { type: 'error', message: msg });
	} finally {
		creating.value = false;
	}
}

async function rotateKey(sub: PublicApimSubscription) {
	if (!confirm(`Rotate API key for "${sub.name}"? The existing key will immediately stop working.`)) return;
	try {
		const res = await apiClient.post(`/apim-admin/subscriptions/${sub.id}/rotate`);
		revealedKey.value = res.data?.data?.raw_key || '';
		emit('notify', { type: 'success', message: `Rotated API key for "${sub.name}".` });
		emit('refresh');
	} catch (err: any) {
		emit('notify', { type: 'error', message: err?.message || 'Failed to rotate key.' });
	}
}

async function toggleStatus(sub: PublicApimSubscription) {
	const nextStatus = sub.status === 'active' ? 'suspended' : 'active';
	try {
		await apiClient.patch(`/apim-admin/subscriptions/${sub.id}`, { status: nextStatus });
		emit('notify', { type: 'success', message: `Subscription "${sub.name}" is now ${nextStatus}.` });
		emit('refresh');
	} catch (err: any) {
		emit('notify', { type: 'error', message: err?.message || 'Failed to update status.' });
	}
}

async function deleteSub(sub: PublicApimSubscription) {
	if (!confirm(`Permanently delete subscription "${sub.name}"?`)) return;
	try {
		await apiClient.delete(`/apim-admin/subscriptions/${sub.id}`);
		emit('notify', { type: 'success', message: `Deleted subscription "${sub.name}".` });
		emit('refresh');
	} catch (err: any) {
		emit('notify', { type: 'error', message: err?.message || 'Failed to delete subscription.' });
	}
}

async function copyKey(key: string) {
	try {
		await navigator.clipboard.writeText(key);
		emit('notify', { type: 'success', message: 'API key copied to clipboard.' });
	} catch {
		emit('notify', { type: 'info', message: 'Select and copy the key manually.' });
	}
}
</script>

<style scoped>
.subs-page {
	display: flex;
	flex-direction: column;
	gap: 18px;
}

.top-bar {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
	gap: 12px;
}

.top-bar h3 {
	margin: 0;
	font-size: 18px;
}

.subtitle {
	margin: 4px 0 0;
	font-size: 13px;
	color: var(--theme--foreground-subdued, #666);
}

.secret-reveal {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
	gap: 12px;
	padding: 16px 20px;
	border-radius: var(--theme--border-radius, 8px);
	background: #ecfdf5;
	border: 1px solid #10b981;
	color: #064e3b;
}

.secret-title {
	font-weight: 700;
	font-size: 13px;
	margin-bottom: 6px;
}

.secret-value {
	display: inline-block;
	padding: 6px 10px;
	background: #fff;
	border: 1px solid #6ee7b7;
	border-radius: 4px;
	font-family: var(--theme--fonts--monospace--font-family, monospace);
	font-size: 13px;
	user-select: all;
}

.secret-actions {
	display: flex;
	gap: 8px;
}

.panel-card {
	background: var(--theme--background, #fff);
	border: 1px solid var(--theme--border-color-subdued, #e2e8f0);
	border-radius: var(--theme--border-radius, 8px);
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
	font-weight: 600;
}

.apim-table td {
	padding: 10px;
	border-bottom: 1px solid var(--theme--border-color-subdued, #f1f5f9);
}

.strong {
	font-weight: 600;
}
.muted {
	font-size: 12px;
	color: var(--theme--foreground-subdued, #666);
}
.mono {
	font-family: var(--theme--fonts--monospace--font-family, monospace);
	font-size: 12px;
}
.row-actions {
	display: flex;
	gap: 6px;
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
.badge.suspended {
	background: #fef3c7;
	color: #b45309;
}
.badge.revoked {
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
	z-index: 600;
	padding: 20px;
}

.modal-box {
	width: 100%;
	max-width: 580px;
	background: var(--theme--background, #fff);
	border-radius: var(--theme--border-radius, 8px);
	overflow: hidden;
}

.modal-head,
.modal-foot {
	display: flex;
	align-items: center;
	justify-content: space-between;
	padding: 16px 20px;
	border-bottom: 1px solid var(--theme--border-color-subdued, #e2e8f0);
}

.modal-foot {
	justify-content: flex-end;
	gap: 8px;
	border-bottom: none;
	border-top: 1px solid var(--theme--border-color-subdued, #e2e8f0);
}

.modal-body {
	padding: 20px;
}

.close-btn {
	border: none;
	background: transparent;
	font-size: 24px;
	cursor: pointer;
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
.field.full {
	grid-column: 1 / -1;
}
.field input {
	padding: 8px 10px;
	border-radius: 6px;
	border: 1px solid var(--theme--border-color, #cbd5e1);
	background: var(--theme--background, #fff);
	color: var(--theme--foreground, #111);
}
.api-checks {
	display: flex;
	flex-direction: column;
	gap: 6px;
}
.checkbox-inline {
	display: flex;
	align-items: center;
	gap: 8px;
	font-size: 13px;
}
</style>

<template>
	<div class="openapi-page">
		<div class="toolbar">
			<select v-model="selectedApiId" class="api-select" @change="fetchSpec">
				<option value="">All Active APIs (Combined Spec)</option>
				<option v-for="a in apis" :key="a.id" :value="a.id">
					{{ a.name }} ({{ a.base_path }})
				</option>
			</select>

			<div class="toolbar-actions">
				<v-button small secondary @click="fetchSpec" :loading="loading">Refresh</v-button>
				<v-button small secondary @click="copySpec">Copy JSON</v-button>
				<v-button small @click="downloadSpec">Download openapi.json</v-button>
			</div>
		</div>

		<div v-if="selectedApi && selectedApi.expose_openapi" class="public-url-box">
			Public OpenAPI Endpoint:
			<code class="mono">{{ publicUrl }}{{ selectedApi.base_path }}/openapi.json</code>
		</div>

		<div class="panel-card">
			<pre class="spec-code">{{ formattedSpec }}</pre>
		</div>
	</div>
</template>

<script setup lang="ts">
import { useApi } from '@directus/extensions-sdk';
import { computed, onMounted, ref } from 'vue';
import type { ApiWithCount } from '../module.vue';

const props = defineProps<{
	apis: ApiWithCount[];
	publicUrl: string;
}>();

const emit = defineEmits<{
	(e: 'notify', payload: { type: 'success' | 'error' | 'info'; message: string }): void;
}>();

const apiClient = useApi();
const selectedApiId = ref('');
const loading = ref(false);
const spec = ref<Record<string, unknown>>({});

const selectedApi = computed(() => props.apis.find((a) => a.id === selectedApiId.value) ?? null);
const formattedSpec = computed(() => JSON.stringify(spec.value, null, 2));

async function fetchSpec() {
	loading.value = true;
	try {
		const url = selectedApiId.value
			? `/apim-admin/apis/${selectedApiId.value}/openapi`
			: '/apim-admin/openapi';
		const res = await apiClient.get(url);
		spec.value = res.data ?? {};
	} catch (err: any) {
		emit('notify', { type: 'error', message: err?.message || 'Failed to generate OpenAPI spec.' });
	} finally {
		loading.value = false;
	}
}

async function copySpec() {
	try {
		await navigator.clipboard.writeText(formattedSpec.value);
		emit('notify', { type: 'success', message: 'OpenAPI 3.1 JSON copied to clipboard.' });
	} catch {
		emit('notify', { type: 'info', message: 'Copy manually from the preview box.' });
	}
}

function downloadSpec() {
	const blob = new Blob([formattedSpec.value], { type: 'application/json' });
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = selectedApi.value ? `${selectedApi.value.slug}-openapi.json` : 'directus-apim-openapi.json';
	a.click();
	URL.revokeObjectURL(url);
}

onMounted(() => {
	fetchSpec();
});
</script>

<style scoped>
.openapi-page {
	display: flex;
	flex-direction: column;
	gap: 14px;
}

.toolbar {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
	gap: 12px;
}

.api-select {
	min-width: 280px;
	padding: 8px 10px;
	border-radius: 6px;
	border: 1px solid var(--theme--border-color, #cbd5e1);
	background: var(--theme--background, #fff);
	color: var(--theme--foreground, #111);
	font-size: 13px;
}

.toolbar-actions {
	display: flex;
	gap: 8px;
}

.public-url-box {
	padding: 10px 14px;
	border-radius: 6px;
	background: var(--theme--background-subdued, #f8fafc);
	border: 1px solid var(--theme--border-color-subdued, #e2e8f0);
	font-size: 13px;
}

.panel-card {
	background: var(--theme--background, #fff);
	border: 1px solid var(--theme--border-color-subdued, #e2e8f0);
	border-radius: 8px;
	padding: 16px;
}

.spec-code {
	margin: 0;
	font-family: var(--theme--fonts--monospace--font-family, monospace);
	font-size: 12px;
	max-height: 620px;
	overflow: auto;
}

.mono {
	font-family: var(--theme--fonts--monospace--font-family, monospace);
}
</style>

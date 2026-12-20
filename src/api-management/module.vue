<template>
	<private-view :title="currentTitle">
		<template #headline>Directus API Management Gateway</template>

		<template #title-outer:prepend>
			<v-button class="header-icon" rounded disabled icon secondary>
				<v-icon name="hub" />
			</v-button>
		</template>

		<template #navigation>
			<nav class="apim-nav">
				<button
					v-for="item in navItems"
					:key="item.id"
					type="button"
					class="apim-nav-item"
					:class="{ active: activeSection === item.id }"
					@click="activeSection = item.id"
				>
					<v-icon :name="item.icon" small />
					<span class="apim-nav-label">{{ item.label }}</span>
					<span v-if="item.badge !== undefined" class="apim-nav-badge">{{ item.badge }}</span>
				</button>
			</nav>
		</template>

		<template #actions>
			<v-button
				v-tooltip.bottom="'Reload gateway routes & clear cache'"
				secondary
				icon
				rounded
				:loading="reloading"
				@click="reloadGateway"
			>
				<v-icon name="refresh" />
			</v-button>
		</template>

		<div class="apim-container">
			<div v-if="bannerMessage" class="apim-banner" :class="bannerType">
				<span>{{ bannerMessage }}</span>
				<button type="button" class="apim-banner-close" @click="bannerMessage = ''">&times;</button>
			</div>

			<OverviewTab
				v-if="activeSection === 'overview'"
				:overview="overview"
				:apis="apis"
				:endpoints="endpoints"
				:loading="loading"
				@navigate="activeSection = $event"
				@refresh="loadAll"
			/>

			<ApisTab
				v-else-if="activeSection === 'apis'"
				:apis="apis"
				:endpoints="endpoints"
				:flows="flows"
				:roles="roles"
				:public-url="publicUrl"
				@refresh="loadAll"
				@notify="showBanner"
				@test-endpoint="openEndpointInTester"
			/>

			<SubscriptionsTab
				v-else-if="activeSection === 'subscriptions'"
				:subscriptions="subscriptions"
				:apis="apis"
				@refresh="loadAll"
				@notify="showBanner"
			/>

			<TestConsoleTab
				v-else-if="activeSection === 'test'"
				:apis="apis"
				:endpoints="endpoints"
				:preselected-endpoint-id="testEndpointId"
				@notify="showBanner"
			/>

			<OpenApiTab
				v-else-if="activeSection === 'openapi'"
				:apis="apis"
				:public-url="publicUrl"
				@notify="showBanner"
			/>

			<LogsTab
				v-else-if="activeSection === 'logs'"
				:apis="apis"
				:endpoints="endpoints"
				@notify="showBanner"
			/>
		</div>
	</private-view>
</template>

<script setup lang="ts">
import { useApi } from '@directus/extensions-sdk';
import { computed, onMounted, ref } from 'vue';
import type {
	ApimApi,
	ApimEndpoint,
	DirectusFlowSummary,
	PublicApimSubscription,
} from '../shared/types.js';
import ApisTab from './components/ApisTab.vue';
import LogsTab from './components/LogsTab.vue';
import OpenApiTab from './components/OpenApiTab.vue';
import OverviewTab from './components/OverviewTab.vue';
import SubscriptionsTab from './components/SubscriptionsTab.vue';
import TestConsoleTab from './components/TestConsoleTab.vue';

export interface RoleSummary {
	id: string;
	name: string;
	icon?: string | null;
	description?: string | null;
}

export interface ApiWithCount extends ApimApi {
	endpoint_count?: number;
}

export interface OverviewPayload {
	counts: {
		apis: number;
		active_apis: number;
		endpoints: number;
		active_endpoints: number;
		subscriptions: number;
		active_subscriptions: number;
		compatible_flows: number;
	};
	stats_24h: {
		requests_24h: number;
		errors_24h: number;
		cache_hits_24h: number;
		avg_duration_ms: number;
	};
	engine: {
		direct_flow_manager: boolean;
		supported_triggers: string[];
	};
	public_url: string;
	recent_logs: Array<Record<string, unknown>>;
}

const props = defineProps<{ section?: string }>();
const api = useApi();

const activeSection = ref<string>(props.section || 'overview');
const loading = ref(false);
const reloading = ref(false);
const bannerMessage = ref('');
const bannerType = ref<'success' | 'error' | 'info'>('info');
const testEndpointId = ref<string | null>(null);

const overview = ref<OverviewPayload | null>(null);
const apis = ref<ApiWithCount[]>([]);
const endpoints = ref<ApimEndpoint[]>([]);
const subscriptions = ref<PublicApimSubscription[]>([]);
const flows = ref<DirectusFlowSummary[]>([]);
const roles = ref<RoleSummary[]>([]);

const publicUrl = computed(() => overview.value?.public_url || window.location.origin);

const navItems = computed(() => [
	{ id: 'overview', label: 'Overview', icon: 'dashboard' },
	{ id: 'apis', label: 'APIs & Endpoints', icon: 'api', badge: endpoints.value.length },
	{ id: 'subscriptions', label: 'API Keys & Subscriptions', icon: 'vpn_key', badge: subscriptions.value.length },
	{ id: 'test', label: 'Test & Trace Console', icon: 'science' },
	{ id: 'openapi', label: 'OpenAPI 3.1 Spec', icon: 'description' },
	{ id: 'logs', label: 'Request Logs', icon: 'receipt_long' },
]);

const currentTitle = computed(() => {
	const found = navItems.value.find((i) => i.id === activeSection.value);
	return found ? found.label : 'API Management';
});

function showBanner(payload: { type: 'success' | 'error' | 'info'; message: string }) {
	bannerType.value = payload.type;
	bannerMessage.value = payload.message;
}

async function loadAll() {
	loading.value = true;
	try {
		const [ovRes, apisRes, epRes, subRes, flowsRes, rolesRes] = await Promise.all([
			api.get('/apim-admin/overview'),
			api.get('/apim-admin/apis'),
			api.get('/apim-admin/endpoints'),
			api.get('/apim-admin/subscriptions'),
			api.get('/apim-admin/flows'),
			api.get('/apim-admin/roles'),
		]);

		overview.value = ovRes.data?.data ?? null;
		apis.value = apisRes.data?.data ?? [];
		endpoints.value = epRes.data?.data ?? [];
		subscriptions.value = subRes.data?.data ?? [];
		flows.value = flowsRes.data?.data ?? [];
		roles.value = rolesRes.data?.data ?? [];
	} catch (err: any) {
		const msg = err?.response?.data?.errors?.[0]?.message || err?.message || 'Failed to load API Management data.';
		showBanner({ type: 'error', message: msg });
	} finally {
		loading.value = false;
	}
}

async function reloadGateway() {
	reloading.value = true;
	try {
		const res = await api.post('/apim-admin/reload');
		const routes = res.data?.data?.routes ?? 0;
		await loadAll();
		showBanner({
			type: 'success',
			message: `Gateway reloaded (${routes} active routes compiled, response cache cleared).`,
		});
	} catch (err: any) {
		showBanner({ type: 'error', message: err?.message || 'Failed to reload gateway.' });
	} finally {
		reloading.value = false;
	}
}

function openEndpointInTester(endpointId: string) {
	testEndpointId.value = endpointId;
	activeSection.value = 'test';
}

onMounted(() => {
	loadAll();
});
</script>

<style scoped>
.apim-nav {
	display: flex;
	flex-direction: column;
	gap: 4px;
	padding: 12px;
}

.apim-nav-item {
	display: flex;
	align-items: center;
	gap: 10px;
	width: 100%;
	padding: 10px 12px;
	border: none;
	border-radius: var(--theme--border-radius, 6px);
	background: transparent;
	color: var(--theme--foreground, #222);
	font-size: 14px;
	font-weight: 500;
	cursor: pointer;
	text-align: left;
	transition: background-color 0.15s ease, color 0.15s ease;
}

.apim-nav-item:hover {
	background: var(--theme--background-normal, rgba(0, 0, 0, 0.05));
}

.apim-nav-item.active {
	background: var(--theme--primary-background, rgba(102, 68, 255, 0.12));
	color: var(--theme--primary, #6644ff);
}

.apim-nav-label {
	flex: 1;
}

.apim-nav-badge {
	font-size: 11px;
	font-weight: 600;
	padding: 2px 7px;
	border-radius: 999px;
	background: var(--theme--background-accent, rgba(0, 0, 0, 0.08));
	color: var(--theme--foreground-subdued, #666);
}

.apim-container {
	padding: 0 var(--content-padding, 32px) var(--content-padding-bottom, 48px);
}

.apim-banner {
	display: flex;
	align-items: center;
	justify-content: space-between;
	padding: 12px 16px;
	margin-bottom: 20px;
	border-radius: var(--theme--border-radius, 6px);
	font-size: 14px;
	font-weight: 500;
}

.apim-banner.success {
	background: color-mix(in srgb, var(--theme--success, #2ecda7) 15%, transparent);
	border: 1px solid var(--theme--success, #2ecda7);
	color: var(--theme--foreground, #111);
}

.apim-banner.error {
	background: color-mix(in srgb, var(--theme--danger, #e35169) 15%, transparent);
	border: 1px solid var(--theme--danger, #e35169);
	color: var(--theme--foreground, #111);
}

.apim-banner.info {
	background: color-mix(in srgb, var(--theme--primary, #6644ff) 12%, transparent);
	border: 1px solid var(--theme--primary, #6644ff);
	color: var(--theme--foreground, #111);
}

.apim-banner-close {
	border: none;
	background: transparent;
	font-size: 20px;
	line-height: 1;
	cursor: pointer;
	color: inherit;
	padding: 0 4px;
}
</style>

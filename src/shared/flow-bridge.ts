import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Knex } from 'knex';
import { APIM_HEADERS, APIM_RESPONSE_MARKER } from './constants.js';
import { getEnvNumber, getEnvString } from './crypto-utils.js';
import { isPlainObject } from './object-utils.js';
import type {
	ApimEndpoint,
	ApimResponseEnvelope,
	DirectusFlowSummary,
	GatewayRequestInput,
} from './types.js';

export interface DirectusFlowManagerLike {
	runOperationFlow(id: string, data: unknown, context: Record<string, unknown>): Promise<unknown>;
	runWebhookFlow(
		id: string,
		data: unknown,
		context: Record<string, unknown>,
	): Promise<{ result: unknown; cacheEnabled?: boolean }>;
	getFlow?(id: string): { id: string; trigger?: string | null; options?: Record<string, unknown> } | undefined;
}

export interface FlowExecutionOutput {
	rawResult: unknown;
	body: unknown;
	explicitStatusCode?: number;
	explicitHeaders?: Record<string, string>;
	explicitContentType?: string;
	durationMs: number;
	engine: 'flow-manager' | 'webhook-loopback';
}

export interface FlowBridgeOptions {
	database: Knex;
	getSchema: () => Promise<unknown>;
	env: Record<string, unknown>;
	logger?: { info: (msg: string) => void; warn: (msg: string) => void; error: (err: unknown, msg?: string) => void };
	internalTriggerToken: string;
	/** Optional injected FlowManager for unit/integration tests */
	flowManagerOverride?: DirectusFlowManagerLike | null;
}

export function isApimResponseEnvelope(value: unknown): value is ApimResponseEnvelope {
	return isPlainObject(value) && value[APIM_RESPONSE_MARKER] === true;
}

export class DirectusFlowBridge {
	private flowManager: DirectusFlowManagerLike | null | undefined;
	private resolutionAttempted = false;

	constructor(private readonly options: FlowBridgeOptions) {
		if (options.flowManagerOverride !== undefined) {
			this.flowManager = options.flowManagerOverride;
			this.resolutionAttempted = true;
		}
	}

	/**
	 * Attempts to resolve Directus 12.7.0's live `FlowManager` singleton from `@directus/api/flows`.
	 * Resolves from both process.cwd() and process.argv[1] so symlinked extensions share the exact same ESM module instance.
	 */
	public async resolveFlowManager(): Promise<DirectusFlowManagerLike | null> {
		if (this.resolutionAttempted) {
			return this.flowManager ?? null;
		}
		this.resolutionAttempted = true;

		const candidateBases = [
			path.join(process.cwd(), 'package.json'),
			process.argv[1] ? path.resolve(process.argv[1]) : null,
			import.meta.url,
		].filter((v): v is string => Boolean(v));

		const specifiers = ['@directus/api/flows', '@directus/api/dist/flows.js'];

		for (const base of candidateBases) {
			try {
				const req = createRequire(base);
				for (const spec of specifiers) {
					try {
						const resolvedPath = req.resolve(spec);
						const mod = (await import(pathToFileURL(resolvedPath).href)) as {
							getFlowManager?: () => DirectusFlowManagerLike;
						};
						if (typeof mod.getFlowManager === 'function') {
							this.flowManager = mod.getFlowManager();
							this.options.logger?.info(
								`[API Management] Connected directly to Directus FlowManager (${spec})`,
							);
							return this.flowManager;
						}
					} catch {
						// Try next specifier
					}
				}
			} catch {
				// Try next base path
			}
		}

		// Final attempt: bare dynamic import with runtime-computed string so Rollup keeps it external
		try {
			const pkg = ['@directus', 'api', 'flows'].join('/');
			const mod = (await import(/* @vite-ignore */ pkg)) as {
				getFlowManager?: () => DirectusFlowManagerLike;
			};
			if (typeof mod.getFlowManager === 'function') {
				this.flowManager = mod.getFlowManager();
				this.options.logger?.info('[API Management] Connected directly to Directus FlowManager');
				return this.flowManager;
			}
		} catch {
			// Fallback to webhook loopback
		}

		this.flowManager = null;
		this.options.logger?.warn(
			'[API Management] Directus internal FlowManager unavailable; webhook flows will execute via internal HTTP loopback.',
		);
		return null;
	}

	public async getEngineStatus(): Promise<{
		direct_flow_manager: boolean;
		supported_triggers: string[];
	}> {
		const fm = await this.resolveFlowManager();
		return {
			direct_flow_manager: fm !== null,
			supported_triggers: fm !== null ? ['operation', 'webhook'] : ['webhook'],
		};
	}

	public async listDirectusFlows(): Promise<DirectusFlowSummary[]> {
		try {
			const hasTable = await this.options.database.schema.hasTable('directus_flows');
			if (!hasTable) return [];

			const rows = await this.options.database('directus_flows')
				.select('id', 'name', 'status', 'trigger', 'options', 'accountability', 'icon', 'color', 'description')
				.orderBy('name', 'asc');

			return rows.map((row: Record<string, unknown>) => ({
				id: String(row['id']),
				name: String(row['name'] ?? row['id']),
				status: String(row['status'] ?? 'active'),
				trigger: row['trigger'] ? String(row['trigger']) : null,
				options:
					typeof row['options'] === 'string'
						? (JSON.parse(row['options']) as Record<string, unknown>)
						: ((row['options'] as Record<string, unknown> | null) ?? null),
				accountability: row['accountability'] ? String(row['accountability']) : null,
				icon: row['icon'] ? String(row['icon']) : null,
				color: row['color'] ? String(row['color']) : null,
				description: row['description'] ? String(row['description']) : null,
			}));
		} catch (err) {
			this.options.logger?.error(err, '[API Management] Failed to read directus_flows');
			return [];
		}
	}

	public async getDirectusFlow(flowId: string): Promise<DirectusFlowSummary | null> {
		try {
			const hasTable = await this.options.database.schema.hasTable('directus_flows');
			if (!hasTable) return null;

			const row = await this.options.database('directus_flows')
				.select('id', 'name', 'status', 'trigger', 'options', 'accountability', 'icon', 'color', 'description')
				.where({ id: flowId })
				.first();

			if (!row) return null;

			return {
				id: String(row['id']),
				name: String(row['name'] ?? row['id']),
				status: String(row['status'] ?? 'active'),
				trigger: row['trigger'] ? String(row['trigger']) : null,
				options:
					typeof row['options'] === 'string'
						? (JSON.parse(row['options']) as Record<string, unknown>)
						: ((row['options'] as Record<string, unknown> | null) ?? null),
				accountability: row['accountability'] ? String(row['accountability']) : null,
				icon: row['icon'] ? String(row['icon']) : null,
				color: row['color'] ? String(row['color']) : null,
				description: row['description'] ? String(row['description']) : null,
			};
		} catch {
			return null;
		}
	}

	public async executeFlow(input: {
		endpoint: ApimEndpoint;
		triggerPayload: unknown;
		request: GatewayRequestInput;
		inboundHeaders: Record<string, string>;
		inboundQuery: Record<string, unknown>;
		inboundBody: unknown;
	}): Promise<FlowExecutionOutput> {
		const { endpoint, triggerPayload, request } = input;
		if (!endpoint.flow_id) {
			throw new Error('Endpoint has no Directus Flow bound and mock mode is disabled.');
		}

		const start = performance.now();
		const fm = await this.resolveFlowManager();
		const flowMeta = await this.getDirectusFlow(endpoint.flow_id);

		if (flowMeta && flowMeta.status !== 'active') {
			throw new Error(`Target Directus Flow "${flowMeta.name}" (${flowMeta.id}) is inactive.`);
		}

		const effectiveTrigger = (flowMeta?.trigger as 'operation' | 'webhook' | null) ?? endpoint.flow_trigger_type;
		const accountability = this.buildAccountability(endpoint, request);
		const schema = request.schema ?? (await this.options.getSchema());

		const runPromise = async (): Promise<{ rawResult: unknown; engine: 'flow-manager' | 'webhook-loopback' }> => {
			if (fm) {
				const flowCtx: Record<string, unknown> = {
					accountability,
					database: this.options.database,
					schema,
				};

				if (effectiveTrigger === 'operation') {
					const rawResult = await fm.runOperationFlow(endpoint.flow_id!, triggerPayload, flowCtx);
					return { rawResult, engine: 'flow-manager' };
				}

				if (effectiveTrigger === 'webhook') {
					const configuredMethod = String(flowMeta?.options?.['method'] ?? 'POST').toUpperCase();
					const webhookKey = `${configuredMethod}-${endpoint.flow_id!}`;
					const { result } = await fm.runWebhookFlow(webhookKey, triggerPayload, flowCtx);
					return { rawResult: result, engine: 'flow-manager' };
				}

				throw new Error(
					`Directus Flow "${endpoint.flow_id}" has trigger type "${effectiveTrigger}". Only "operation" (Another Flow) and "webhook" flows can be bound to API Management endpoints.`,
				);
			}

			// Fallback when internal FlowManager cannot be resolved: HTTP loopback for webhook flows
			if (effectiveTrigger !== 'webhook') {
				throw new Error(
					'Directus FlowManager is not directly accessible in this runtime. Switch the target Flow trigger to "Webhook" to use internal loopback execution.',
				);
			}

			const configuredMethod = String(flowMeta?.options?.['method'] ?? 'POST').toUpperCase();
			const rawResult = await this.invokeWebhookLoopback({
				flowId: endpoint.flow_id!,
				method: configuredMethod,
				triggerPayload,
				originalAuthHeader:
					endpoint.accountability_mode === 'inherit'
						? firstHeader(request.headers['authorization'])
						: undefined,
				timeoutMs: endpoint.timeout_ms,
			});
			return { rawResult, engine: 'webhook-loopback' };
		};

		const { rawResult, engine } = await withTimeout(runPromise(), endpoint.timeout_ms, endpoint.flow_id);
		const durationMs = Math.round((performance.now() - start) * 100) / 100;

		// Unwrap custom `apim-response` Flow Operation envelope if present
		if (isApimResponseEnvelope(rawResult)) {
			return {
				rawResult,
				body: rawResult.body,
				explicitStatusCode: rawResult.status_code,
				explicitHeaders: rawResult.headers,
				explicitContentType: rawResult.content_type,
				durationMs,
				engine,
			};
		}

		return {
			rawResult,
			body: rawResult,
			durationMs,
			engine,
		};
	}

	private buildAccountability(endpoint: ApimEndpoint, request: GatewayRequestInput): Record<string, unknown> {
		const baseMeta = {
			ip: request.ip ?? request.accountability?.ip ?? null,
			userAgent: request.accountability?.userAgent ?? firstHeader(request.headers['user-agent']) ?? null,
			origin: request.accountability?.origin ?? firstHeader(request.headers['origin']) ?? null,
		};

		switch (endpoint.accountability_mode) {
			case 'admin':
				return {
					...baseMeta,
					user: request.accountability?.user ?? null,
					role: request.accountability?.role ?? null,
					roles: request.accountability?.roles ?? [],
					admin: true,
					app: true,
				};
			case 'public':
				return {
					...baseMeta,
					user: null,
					role: null,
					roles: [],
					admin: false,
					app: false,
				};
			case 'role':
				return {
					...baseMeta,
					user: request.accountability?.user ?? null,
					role: endpoint.accountability_role ?? null,
					roles: endpoint.accountability_role ? [endpoint.accountability_role] : [],
					admin: false,
					app: false,
				};
			case 'inherit':
			default:
				return request.accountability
					? { ...baseMeta, ...request.accountability }
					: {
							...baseMeta,
							user: null,
							role: null,
							roles: [],
							admin: false,
							app: false,
						};
		}
	}

	private async invokeWebhookLoopback(input: {
		flowId: string;
		method: string;
		triggerPayload: unknown;
		originalAuthHeader?: string;
		timeoutMs: number;
	}): Promise<unknown> {
		const port = getEnvNumber(this.options.env, 'PORT', 8055);
		const host = getEnvString(this.options.env, 'APIM_LOOPBACK_HOST', '127.0.0.1');
		const baseUrl = `http://${host}:${port}`;
		const url = new URL(`/flows/trigger/${input.flowId}`, baseUrl);

		const headers: Record<string, string> = {
			[APIM_HEADERS.INTERNAL_TRIGGER_TOKEN]: this.options.internalTriggerToken,
			accept: 'application/json',
		};

		if (input.originalAuthHeader) {
			headers['authorization'] = input.originalAuthHeader;
		}

		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), input.timeoutMs);

		try {
			let body: string | undefined;
			if (input.method === 'GET') {
				if (isPlainObject(input.triggerPayload)) {
					const queryObj = isPlainObject(input.triggerPayload['query'])
						? (input.triggerPayload['query'] as Record<string, unknown>)
						: input.triggerPayload;
					for (const [k, v] of Object.entries(queryObj)) {
						if (v !== undefined && v !== null) {
							url.searchParams.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
						}
					}
				}
			} else {
				headers['content-type'] = 'application/json';
				body = JSON.stringify(input.triggerPayload ?? {});
			}

			const response = await fetch(url.toString(), {
				method: input.method,
				headers,
				body,
				signal: controller.signal,
			});

			const text = await response.text();
			let parsed: unknown = text;
			try {
				parsed = text ? JSON.parse(text) : null;
			} catch {
				// Keep text body
			}

			if (!response.ok) {
				const errMsg =
					isPlainObject(parsed) && typeof parsed['message'] === 'string'
						? parsed['message']
						: `Webhook Flow returned HTTP ${response.status}`;
				throw new Error(errMsg);
			}

			return parsed;
		} finally {
			clearTimeout(timer);
		}
	}
}

function firstHeader(val: string | string[] | undefined): string | undefined {
	if (Array.isArray(val)) return val[0];
	return val;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, flowId: string): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			promise,
			new Promise<never>((_resolve, reject) => {
				timer = setTimeout(() => {
					reject(new Error(`Directus Flow "${flowId}" timed out after ${timeoutMs}ms.`));
				}, timeoutMs);
			}),
		]);
	} finally {
		if (timer) clearTimeout(timer);
	}
}

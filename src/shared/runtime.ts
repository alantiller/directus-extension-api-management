import crypto from 'node:crypto';
import type { Knex } from 'knex';
import { getEnvNumber, getEnvString } from './crypto-utils.js';
import { DirectusFlowBridge } from './flow-bridge.js';
import { ApimGatewayEngine, type GatewaySnapshot } from './gateway-engine.js';
import { ApimRepository } from './repository.js';
import { ensureApimTables } from './schema-bootstrap.js';

export interface RuntimeInitContext {
	database: Knex;
	getSchema: () => Promise<unknown>;
	env: Record<string, unknown>;
	logger: {
		info: (msg: string) => void;
		warn: (msg: string) => void;
		error: (err: unknown, msg?: string) => void;
	};
}

/**
 * Shared singleton runtime used by both `apim-gateway-hook` and `apim-admin` inside the same bundle.
 * Keeps the compiled route table, subscription hashes, direct-trigger protection set, and response cache in sync.
 */
export class ApimGatewayRuntime {
	public readonly internalTriggerToken = crypto.randomBytes(32).toString('hex');
	public readonly repository: ApimRepository;
	public readonly flowBridge: DirectusFlowBridge;
	public readonly engine: ApimGatewayEngine;

	private snapshot: GatewaySnapshot | null = null;
	private reloadPromise: Promise<GatewaySnapshot> | null = null;
	private readonly snapshotTtlMs: number;
	private tablesReady = false;

	constructor(private readonly ctx: RuntimeInitContext) {
		this.snapshotTtlMs = getEnvNumber(ctx.env, 'APIM_CACHE_TTL_MS', 15_000);
		const publicUrl = getEnvString(ctx.env, 'PUBLIC_URL', 'http://localhost:8055');

		this.repository = new ApimRepository(ctx.database);
		this.flowBridge = new DirectusFlowBridge({
			database: ctx.database,
			getSchema: ctx.getSchema,
			env: ctx.env,
			logger: ctx.logger,
			internalTriggerToken: this.internalTriggerToken,
		});

		this.engine = new ApimGatewayEngine(
			this.repository,
			this.flowBridge,
			() => this.getSnapshot(),
			publicUrl,
			ctx.logger,
		);
	}

	public async initialize(): Promise<void> {
		if (!this.tablesReady) {
			await ensureApimTables(this.ctx.database, this.ctx.logger);
			this.tablesReady = true;
		}
		await this.reload();
	}

	public async getSnapshot(): Promise<GatewaySnapshot> {
		if (!this.tablesReady) {
			await ensureApimTables(this.ctx.database, this.ctx.logger);
			this.tablesReady = true;
		}

		const now = Date.now();
		if (this.snapshot && now - this.snapshot.loadedAt < this.snapshotTtlMs) {
			return this.snapshot;
		}

		return this.reload();
	}

	public async reload(): Promise<GatewaySnapshot> {
		if (this.reloadPromise) return this.reloadPromise;

		this.reloadPromise = (async () => {
			if (!this.tablesReady) {
				await ensureApimTables(this.ctx.database, this.ctx.logger);
				this.tablesReady = true;
			}
			const [apis, endpoints, subscriptions] = await Promise.all([
				this.repository.listApis(),
				this.repository.listEndpoints(),
				this.repository.listSubscriptionsInternal(),
			]);
			this.snapshot = ApimGatewayEngine.buildSnapshot(apis, endpoints, subscriptions);
			return this.snapshot;
		})().finally(() => {
			this.reloadPromise = null;
		});

		return this.reloadPromise;
	}

	public invalidateCache(scope?: { apiId?: string; endpointId?: string }): void {
		if (scope?.endpointId) {
			this.engine.cache.invalidateEndpoint(scope.endpointId);
		} else if (scope?.apiId) {
			this.engine.cache.invalidateApi(scope.apiId);
		} else {
			this.engine.cache.clear();
		}
	}
}

let sharedRuntime: ApimGatewayRuntime | null = null;

export function getApimRuntime(ctx: RuntimeInitContext): ApimGatewayRuntime {
	if (!sharedRuntime) {
		sharedRuntime = new ApimGatewayRuntime(ctx);
	}
	return sharedRuntime;
}

export function resetApimRuntime(): void {
	sharedRuntime = null;
}

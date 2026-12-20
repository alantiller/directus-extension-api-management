import crypto from 'node:crypto';
import { defineHook } from '@directus/extensions-sdk';
import type { Application, NextFunction, Request, Response } from 'express';
import { APIM_HEADERS, HTTP_METHODS, type HttpMethod } from '../shared/constants.js';
import { getEnvNumber } from '../shared/crypto-utils.js';
import { getApimRuntime } from '../shared/runtime.js';

const DIRECT_TRIGGER_RE = /^\/flows\/trigger\/([0-9a-fA-F-]{36})\/?$/;

const FAST_SKIP_PREFIXES = ['/admin', '/apim-admin', '/assets', '/extensions', '/server'];

function timingSafeEqualStr(a: string, b: string): boolean {
	const bufA = Buffer.from(a, 'utf8');
	const bufB = Buffer.from(b, 'utf8');
	if (bufA.length !== bufB.length || bufA.length === 0) return false;
	return crypto.timingSafeEqual(bufA, bufB);
}

function resolveClientIp(req: Request): string | null {
	const forwarded = req.headers['x-forwarded-for'];
	if (typeof forwarded === 'string' && forwarded.trim().length > 0) {
		return forwarded.split(',')[0]?.trim() ?? null;
	}
	return req.ip ?? req.socket?.remoteAddress ?? null;
}

export default defineHook(({ init, action, schedule }, context) => {
	const { database, getSchema, env, logger } = context;

	const runtime = getApimRuntime({
		database,
		getSchema,
		env,
		logger,
	});

	/**
	 * 1. Direct Flow Trigger Lockdown Guard (runs before Directus core `/flows` router).
	 * Prevents callers from bypassing APIM policies by calling `/flows/trigger/<uuid>` directly
	 * for endpoints that have `protect_direct_trigger` enabled.
	 */
	init('routes.before', (meta) => {
		const app = meta['app'] as Application;
		if (!app) return;
		app.use(async (req: Request, res: Response, next: NextFunction) => {
			const match = DIRECT_TRIGGER_RE.exec(req.path);
			if (!match) return next();

			const flowId = match[1]!;
			try {
				const snapshot = await runtime.getSnapshot();
				if (!snapshot.protectedFlowIds.has(flowId)) {
					return next();
				}

				const provided = req.headers[APIM_HEADERS.INTERNAL_TRIGGER_TOKEN];
				const tokenStr = Array.isArray(provided) ? provided[0] : provided;
				if (tokenStr && timingSafeEqualStr(tokenStr, runtime.internalTriggerToken)) {
					return next();
				}

				res.status(403).json({
					error: {
						code: 'APIM_DIRECT_TRIGGER_BLOCKED',
						message:
							'Direct invocation of this Flow webhook trigger is restricted by API Management. Call the registered API Management endpoint instead.',
					},
				});
			} catch (err) {
				logger.error(err, '[API Management] Error evaluating direct trigger guard');
				next();
			}
		});
	});

	/**
	 * 2. Dynamic APIM Gateway Router (runs after core Directus routes and before custom endpoints & 404).
	 * Serves all registered custom API paths dynamically with zero restarts required.
	 */
	init('routes.custom.before', async (meta) => {
		const app = meta['app'] as Application;
		if (!app) return;
		try {
			await runtime.initialize();
			const status = await runtime.flowBridge.getEngineStatus();
			logger.info(
				`[API Management] Gateway initialized (Direct FlowManager: ${status.direct_flow_manager ? 'enabled' : 'fallback-loopback'})`,
			);
		} catch (err) {
			logger.error(err, '[API Management] Failed to initialize tables on startup; will retry lazily.');
		}

		app.use(async (req: Request, res: Response, next: NextFunction) => {
			for (const prefix of FAST_SKIP_PREFIXES) {
				if (req.path === prefix || req.path.startsWith(prefix + '/')) {
					return next();
				}
			}

			const upperMethod = req.method.toUpperCase() as HttpMethod;
			if (!HTTP_METHODS.includes(upperMethod)) {
				return next();
			}

			try {
				const extReq = req as Request & {
					accountability?: Record<string, unknown> | null;
					schema?: unknown;
					rawBody?: Buffer;
				};

				const result = await runtime.engine.handleRequest({
					method: upperMethod,
					path: req.path,
					headers: req.headers,
					query: (req.query as Record<string, unknown>) ?? {},
					body: req.body,
					rawBody: extReq.rawBody,
					ip: resolveClientIp(req),
					accountability: (extReq.accountability as Record<string, unknown> | null | undefined) ?? null,
					schema: extReq.schema,
					traceEnabled: false,
				});

				if (!result.matched) {
					return next();
				}

				for (const [key, value] of Object.entries(result.headers)) {
					if (value !== undefined) {
						res.setHeader(key, value);
					}
				}

				if (result.statusCode === 204 || upperMethod === 'HEAD') {
					res.status(result.statusCode).end();
					return;
				}

				if (result.contentType && !result.headers['content-type']) {
					res.setHeader('content-type', result.contentType);
				}

				if (result.body === undefined || result.body === null) {
					if (result.contentType.includes('application/json')) {
						res.status(result.statusCode).json(result.body ?? null);
					} else {
						res.status(result.statusCode).send('');
					}
					return;
				}

				if (result.contentType.includes('application/json') || typeof result.body === 'object') {
					res.status(result.statusCode).json(result.body);
				} else {
					res.status(result.statusCode).send(String(result.body));
				}
			} catch (err) {
				logger.error(err, '[API Management] Unhandled gateway error');
				res.status(500).json({
					error: {
						code: 'APIM_INTERNAL_ERROR',
						message: 'An unexpected error occurred in the API Management gateway.',
					},
				});
			}
		});
	});

	/**
	 * 3. Keep runtime aware when Directus Flows are updated.
	 */
	action('flows.create', () => {
		runtime.reload().catch(() => {});
	});
	action('flows.update', () => {
		runtime.reload().catch(() => {});
	});
	action('flows.delete', () => {
		runtime.reload().catch(() => {});
	});

	/**
	 * 4. Daily log retention cleanup (default: 30 days, configurable via APIM_LOG_RETENTION_DAYS).
	 */
	schedule('0 3 * * *', async () => {
		try {
			const retentionDays = getEnvNumber(env, 'APIM_LOG_RETENTION_DAYS', 30);
			const deleted = await runtime.repository.pruneLogsOlderThan(retentionDays);
			if (deleted > 0) {
				logger.info(`[API Management] Pruned ${deleted} log entries older than ${retentionDays} days.`);
			}
		} catch (err) {
			logger.error(err, '[API Management] Log retention cleanup failed');
		}
	});
});

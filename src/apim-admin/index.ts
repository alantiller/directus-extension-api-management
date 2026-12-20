import { defineEndpoint } from '@directus/extensions-sdk';
import type { NextFunction, Request, Response } from 'express';
import { HTTP_METHODS, type HttpMethod } from '../shared/constants.js';
import { getEnvString } from '../shared/crypto-utils.js';
import { generateOpenApiSpec } from '../shared/openapi-generator.js';
import { getApimRuntime } from '../shared/runtime.js';

type AuthedRequest = Request & {
	accountability?: {
		user?: string | null;
		role?: string | null;
		roles?: string[];
		admin?: boolean;
		app?: boolean;
		ip?: string | null;
		userAgent?: string | null;
		origin?: string | null;
	} | null;
	schema?: unknown;
};

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
	const authed = req as AuthedRequest;
	if (!authed.accountability?.admin) {
		res.status(403).json({
			errors: [
				{
					message: 'Administrator privileges are required to manage API Management.',
					extensions: { code: 'FORBIDDEN' },
				},
			],
		});
		return;
	}
	next();
}

function sendError(res: Response, err: unknown, defaultStatus = 400): void {
	const message = err instanceof Error ? err.message : String(err);
	const status = message.toLowerCase().includes('not found') ? 404 : defaultStatus;
	res.status(status).json({
		errors: [{ message }],
	});
}

export default defineEndpoint({
	id: 'apim-admin',
	handler: (router, context) => {
		const { database, getSchema, env, logger } = context;
		const publicUrl = getEnvString(env, 'PUBLIC_URL', 'http://localhost:8055');

		const runtime = getApimRuntime({
			database,
			getSchema,
			env,
			logger,
		});

		router.use(requireAdmin);

		// Ensure tables exist before handling any admin request
		router.use(async (_req, res, next) => {
			try {
				await runtime.getSnapshot();
				next();
			} catch (err) {
				logger.error(err, '[API Management] Failed to bootstrap tables in admin endpoint');
				sendError(res, err, 500);
			}
		});

		// -------------------------------------------------------------------------
		// Overview & Environment Status
		// -------------------------------------------------------------------------
		router.get('/overview', async (_req, res) => {
			try {
				const [apis, endpoints, subscriptions, flows, stats, engineStatus, recentLogs] = await Promise.all([
					runtime.repository.listApis(),
					runtime.repository.listEndpoints(),
					runtime.repository.listSubscriptions(),
					runtime.flowBridge.listDirectusFlows(),
					runtime.repository.getStats24h(),
					runtime.flowBridge.getEngineStatus(),
					runtime.repository.queryLogs({ limit: 10, offset: 0 }),
				]);

				res.json({
					data: {
						counts: {
							apis: apis.length,
							active_apis: apis.filter((a) => a.status === 'active').length,
							endpoints: endpoints.length,
							active_endpoints: endpoints.filter((e) => e.status === 'active').length,
							subscriptions: subscriptions.length,
							active_subscriptions: subscriptions.filter((s) => s.status === 'active').length,
							compatible_flows: flows.filter((f) => f.trigger === 'operation' || f.trigger === 'webhook').length,
						},
						stats_24h: stats,
						engine: engineStatus,
						public_url: publicUrl,
						recent_logs: recentLogs.data,
					},
				});
			} catch (err) {
				sendError(res, err, 500);
			}
		});

		// -------------------------------------------------------------------------
		// Directus Metadata Lookups (Flows & Roles)
		// -------------------------------------------------------------------------
		router.get('/flows', async (_req, res) => {
			try {
				const flows = await runtime.flowBridge.listDirectusFlows();
				res.json({ data: flows });
			} catch (err) {
				sendError(res, err, 500);
			}
		});

		router.get('/roles', async (_req, res) => {
			try {
				const hasRoles = await database.schema.hasTable('directus_roles');
				if (!hasRoles) {
					res.json({ data: [] });
					return;
				}
				const roles = await database('directus_roles').select('id', 'name', 'icon', 'description').orderBy('name', 'asc');
				res.json({ data: roles });
			} catch (err) {
				sendError(res, err, 500);
			}
		});

		// -------------------------------------------------------------------------
		// APIs CRUD
		// -------------------------------------------------------------------------
		router.get('/apis', async (_req, res) => {
			try {
				const [apis, endpoints] = await Promise.all([
					runtime.repository.listApis(),
					runtime.repository.listEndpoints(),
				]);
				const countByApi = new Map<string, number>();
				for (const ep of endpoints) {
					countByApi.set(ep.api_id, (countByApi.get(ep.api_id) ?? 0) + 1);
				}
				res.json({
					data: apis.map((api) => ({
						...api,
						endpoint_count: countByApi.get(api.id) ?? 0,
					})),
				});
			} catch (err) {
				sendError(res, err, 500);
			}
		});

		router.get('/apis/:id', async (req, res) => {
			try {
				const api = await runtime.repository.getApi(req.params['id']!);
				if (!api) return sendError(res, new Error('API not found.'), 404);
				const endpoints = await runtime.repository.listEndpoints(api.id);
				res.json({ data: { ...api, endpoints } });
			} catch (err) {
				sendError(res, err, 500);
			}
		});

		router.post('/apis', async (req, res) => {
			try {
				const created = await runtime.repository.createApi(req.body ?? {});
				await runtime.reload();
				res.status(201).json({ data: created });
			} catch (err) {
				sendError(res, err, 400);
			}
		});

		router.patch('/apis/:id', async (req, res) => {
			try {
				const updated = await runtime.repository.updateApi(req.params['id']!, req.body ?? {});
				if (!updated) return sendError(res, new Error('API not found.'), 404);
				runtime.invalidateCache({ apiId: updated.id });
				await runtime.reload();
				res.json({ data: updated });
			} catch (err) {
				sendError(res, err, 400);
			}
		});

		router.delete('/apis/:id', async (req, res) => {
			try {
				const id = req.params['id']!;
				const deleted = await runtime.repository.deleteApi(id);
				if (!deleted) return sendError(res, new Error('API not found.'), 404);
				runtime.invalidateCache({ apiId: id });
				await runtime.reload();
				res.status(204).end();
			} catch (err) {
				sendError(res, err, 500);
			}
		});

		router.get('/apis/:id/openapi', async (req, res) => {
			try {
				const api = await runtime.repository.getApi(req.params['id']!);
				if (!api) return sendError(res, new Error('API not found.'), 404);
				const endpoints = await runtime.repository.listEndpoints(api.id);
				const spec = generateOpenApiSpec({
					apis: [api],
					endpoints,
					serverUrl: publicUrl,
				});
				res.json(spec);
			} catch (err) {
				sendError(res, err, 500);
			}
		});

		// -------------------------------------------------------------------------
		// Endpoints CRUD
		// -------------------------------------------------------------------------
		router.get('/endpoints', async (req, res) => {
			try {
				const apiId = typeof req.query['api_id'] === 'string' ? req.query['api_id'] : undefined;
				const endpoints = await runtime.repository.listEndpoints(apiId);
				res.json({ data: endpoints });
			} catch (err) {
				sendError(res, err, 500);
			}
		});

		router.get('/endpoints/:id', async (req, res) => {
			try {
				const endpoint = await runtime.repository.getEndpoint(req.params['id']!);
				if (!endpoint) return sendError(res, new Error('Endpoint not found.'), 404);
				res.json({ data: endpoint });
			} catch (err) {
				sendError(res, err, 500);
			}
		});

		router.post('/endpoints', async (req, res) => {
			try {
				const created = await runtime.repository.createEndpoint(req.body ?? {});
				await runtime.reload();
				res.status(201).json({ data: created });
			} catch (err) {
				sendError(res, err, 400);
			}
		});

		router.patch('/endpoints/:id', async (req, res) => {
			try {
				const updated = await runtime.repository.updateEndpoint(req.params['id']!, req.body ?? {});
				if (!updated) return sendError(res, new Error('Endpoint not found.'), 404);
				runtime.invalidateCache({ endpointId: updated.id });
				await runtime.reload();
				res.json({ data: updated });
			} catch (err) {
				sendError(res, err, 400);
			}
		});

		router.delete('/endpoints/:id', async (req, res) => {
			try {
				const id = req.params['id']!;
				const deleted = await runtime.repository.deleteEndpoint(id);
				if (!deleted) return sendError(res, new Error('Endpoint not found.'), 404);
				runtime.invalidateCache({ endpointId: id });
				await runtime.reload();
				res.status(204).end();
			} catch (err) {
				sendError(res, err, 500);
			}
		});

		// -------------------------------------------------------------------------
		// Subscriptions / API Keys CRUD
		// -------------------------------------------------------------------------
		router.get('/subscriptions', async (_req, res) => {
			try {
				const subscriptions = await runtime.repository.listSubscriptions();
				res.json({ data: subscriptions });
			} catch (err) {
				sendError(res, err, 500);
			}
		});

		router.post('/subscriptions', async (req, res) => {
			try {
				const created = await runtime.repository.createSubscription(req.body ?? {});
				await runtime.reload();
				res.status(201).json({ data: created });
			} catch (err) {
				sendError(res, err, 400);
			}
		});

		router.patch('/subscriptions/:id', async (req, res) => {
			try {
				const updated = await runtime.repository.updateSubscription(req.params['id']!, req.body ?? {});
				if (!updated) return sendError(res, new Error('Subscription not found.'), 404);
				await runtime.reload();
				res.json({ data: updated });
			} catch (err) {
				sendError(res, err, 400);
			}
		});

		router.post('/subscriptions/:id/rotate', async (req, res) => {
			try {
				const rotated = await runtime.repository.rotateSubscriptionKey(req.params['id']!);
				if (!rotated) return sendError(res, new Error('Subscription not found.'), 404);
				await runtime.reload();
				res.json({ data: rotated });
			} catch (err) {
				sendError(res, err, 400);
			}
		});

		router.delete('/subscriptions/:id', async (req, res) => {
			try {
				const deleted = await runtime.repository.deleteSubscription(req.params['id']!);
				if (!deleted) return sendError(res, new Error('Subscription not found.'), 404);
				await runtime.reload();
				res.status(204).end();
			} catch (err) {
				sendError(res, err, 500);
			}
		});

		// -------------------------------------------------------------------------
		// OpenAPI 3.1 Combined Spec
		// -------------------------------------------------------------------------
		router.get('/openapi', async (req, res) => {
			try {
				const apiId = typeof req.query['api_id'] === 'string' ? req.query['api_id'] : undefined;
				const [apis, endpoints] = await Promise.all([
					apiId ? runtime.repository.getApi(apiId).then((a) => (a ? [a] : [])) : runtime.repository.listApis(),
					runtime.repository.listEndpoints(apiId),
				]);

				const spec = generateOpenApiSpec({
					apis,
					endpoints,
					serverUrl: publicUrl,
				});
				res.json(spec);
			} catch (err) {
				sendError(res, err, 500);
			}
		});

		// -------------------------------------------------------------------------
		// Live Test Console with Step-by-Step Policy Trace
		// -------------------------------------------------------------------------
		router.post('/test', async (req, res) => {
			try {
				const authed = req as AuthedRequest;
				const payload = (req.body ?? {}) as {
					method?: string;
					path?: string;
					headers?: Record<string, string>;
					query?: Record<string, unknown>;
					body?: unknown;
					use_admin_session?: boolean;
				};

				const method = String(payload.method ?? 'GET').toUpperCase() as HttpMethod;
				if (!HTTP_METHODS.includes(method)) {
					return sendError(res, new Error(`Invalid HTTP method "${method}".`), 400);
				}

				if (!payload.path || typeof payload.path !== 'string') {
					return sendError(res, new Error('Request path is required.'), 400);
				}

				const rawBody =
					payload.body === undefined || payload.body === null
						? undefined
						: typeof payload.body === 'string'
							? Buffer.from(payload.body, 'utf8')
							: Buffer.from(JSON.stringify(payload.body), 'utf8');

				const result = await runtime.engine.handleRequest({
					method,
					path: payload.path,
					headers: payload.headers ?? {},
					query: payload.query ?? {},
					body: payload.body,
					rawBody,
					ip: req.ip ?? '127.0.0.1',
					accountability: payload.use_admin_session !== false ? authed.accountability ?? null : null,
					schema: authed.schema,
					traceEnabled: true,
				});

				res.json({ data: result });
			} catch (err) {
				sendError(res, err, 500);
			}
		});

		// -------------------------------------------------------------------------
		// Logs & Analytics
		// -------------------------------------------------------------------------
		router.get('/logs', async (req, res) => {
			try {
				const result = await runtime.repository.queryLogs({
					api_id: typeof req.query['api_id'] === 'string' ? req.query['api_id'] : undefined,
					endpoint_id: typeof req.query['endpoint_id'] === 'string' ? req.query['endpoint_id'] : undefined,
					method: typeof req.query['method'] === 'string' ? req.query['method'] : undefined,
					status_min: req.query['status_min'] ? Number(req.query['status_min']) : undefined,
					status_max: req.query['status_max'] ? Number(req.query['status_max']) : undefined,
					search: typeof req.query['search'] === 'string' ? req.query['search'] : undefined,
					limit: req.query['limit'] ? Number(req.query['limit']) : 50,
					offset: req.query['offset'] ? Number(req.query['offset']) : 0,
				});
				res.json(result);
			} catch (err) {
				sendError(res, err, 500);
			}
		});

		router.get('/logs/:id', async (req, res) => {
			try {
				const log = await runtime.repository.getLog(req.params['id']!);
				if (!log) return sendError(res, new Error('Log entry not found.'), 404);
				res.json({ data: log });
			} catch (err) {
				sendError(res, err, 500);
			}
		});

		router.delete('/logs', async (_req, res) => {
			try {
				const deleted = await runtime.repository.clearAllLogs();
				res.json({ data: { deleted } });
			} catch (err) {
				sendError(res, err, 500);
			}
		});

		// -------------------------------------------------------------------------
		// Manual Cache & Route Table Reload
		// -------------------------------------------------------------------------
		router.post('/reload', async (_req, res) => {
			try {
				runtime.invalidateCache();
				const snapshot = await runtime.reload();
				res.json({
					data: {
						reloaded: true,
						routes: snapshot.routes.length,
						protected_flows: snapshot.protectedFlowIds.size,
						loaded_at: new Date(snapshot.loadedAt).toISOString(),
					},
				});
			} catch (err) {
				sendError(res, err, 500);
			}
		});
	},
});

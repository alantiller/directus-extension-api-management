import type { Knex } from 'knex';
import { APIM_TABLES } from './constants.js';

let bootstrapPromise: Promise<void> | null = null;
let bootstrappedDb: Knex | null = null;

/**
 * Idempotently creates the API Management tables via Knex.
 * Designed for full cross-database compatibility across PostgreSQL, SQLite, MySQL, MariaDB, and MSSQL.
 */
export async function ensureApimTables(database: Knex, logger?: { info: (msg: string) => void }): Promise<void> {
	if (bootstrapPromise && bootstrappedDb === database) {
		return bootstrapPromise;
	}

	bootstrappedDb = database;
	bootstrapPromise = createTablesIfMissing(database, logger).catch((err) => {
		bootstrapPromise = null;
		bootstrappedDb = null;
		throw err;
	});

	return bootstrapPromise;
}

export function resetBootstrapState(): void {
	bootstrapPromise = null;
	bootstrappedDb = null;
}

async function createTablesIfMissing(database: Knex, logger?: { info: (msg: string) => void }): Promise<void> {
	const created: string[] = [];

	if (!(await database.schema.hasTable(APIM_TABLES.APIS))) {
		await database.schema.createTable(APIM_TABLES.APIS, (table) => {
			table.string('id', 36).primary();
			table.string('name', 255).notNullable();
			table.string('slug', 128).notNullable().unique();
			table.text('description').nullable();
			table.string('version', 64).notNullable().defaultTo('1.0.0');
			table.string('base_path', 255).notNullable().unique();
			table.string('status', 32).notNullable().defaultTo('active');
			table.string('default_auth_mode', 64).notNullable().defaultTo('none');
			table.boolean('expose_openapi').notNullable().defaultTo(true);
			table.text('global_policies').notNullable().defaultTo('{}');
			table.string('date_created', 64).notNullable();
			table.string('date_updated', 64).notNullable();
		});
		created.push(APIM_TABLES.APIS);
	}

	if (!(await database.schema.hasTable(APIM_TABLES.ENDPOINTS))) {
		await database.schema.createTable(APIM_TABLES.ENDPOINTS, (table) => {
			table.string('id', 36).primary();
			table.string('api_id', 36).notNullable().index();
			table.string('name', 255).notNullable();
			table.text('description').nullable();
			table.string('method', 16).notNullable().defaultTo('GET');
			table.string('path', 255).notNullable().defaultTo('/');
			table.string('status', 32).notNullable().defaultTo('active');
			table.string('flow_id', 36).nullable().index();
			table.string('flow_trigger_type', 32).notNullable().defaultTo('operation');
			table.boolean('protect_direct_trigger').notNullable().defaultTo(false);
			table.string('accountability_mode', 32).notNullable().defaultTo('inherit');
			table.string('accountability_role', 36).nullable();
			table.string('auth_mode', 64).nullable();
			table.text('allowed_roles').notNullable().defaultTo('[]');
			table.text('hmac_config').nullable();
			table.text('rate_limit').nullable();
			table.text('ip_filter').nullable();
			table.text('cors').nullable();
			table.text('inbound_policy').notNullable().defaultTo('{}');
			table.text('outbound_policy').notNullable().defaultTo('{}');
			table.text('cache_policy').nullable();
			table.text('mock_policy').nullable();
			table.integer('timeout_ms').notNullable().defaultTo(30000);
			table.boolean('async_mode').notNullable().defaultTo(false);
			table.boolean('log_payloads').notNullable().defaultTo(false);
			table.string('date_created', 64).notNullable();
			table.string('date_updated', 64).notNullable();
		});
		created.push(APIM_TABLES.ENDPOINTS);
	}

	if (!(await database.schema.hasTable(APIM_TABLES.SUBSCRIPTIONS))) {
		await database.schema.createTable(APIM_TABLES.SUBSCRIPTIONS, (table) => {
			table.string('id', 36).primary();
			table.string('name', 255).notNullable();
			table.text('description').nullable();
			table.string('key_prefix', 64).notNullable();
			table.string('key_hash', 128).notNullable().unique();
			table.string('status', 32).notNullable().defaultTo('active');
			table.text('api_ids').notNullable().defaultTo('[]');
			table.text('scopes').notNullable().defaultTo('[]');
			table.text('rate_limit_override').nullable();
			table.integer('monthly_quota').nullable();
			table.text('ip_allowlist').notNullable().defaultTo('[]');
			table.string('expires_at', 64).nullable();
			table.string('last_used_at', 64).nullable();
			table.integer('usage_count').notNullable().defaultTo(0);
			table.string('date_created', 64).notNullable();
			table.string('date_updated', 64).notNullable();
		});
		created.push(APIM_TABLES.SUBSCRIPTIONS);
	}

	if (!(await database.schema.hasTable(APIM_TABLES.LOGS))) {
		await database.schema.createTable(APIM_TABLES.LOGS, (table) => {
			table.string('id', 36).primary();
			table.string('request_id', 64).notNullable().index();
			table.string('api_id', 36).nullable().index();
			table.string('endpoint_id', 36).nullable().index();
			table.string('subscription_id', 36).nullable().index();
			table.string('flow_id', 36).nullable();
			table.string('method', 16).notNullable();
			table.string('path', 512).notNullable();
			table.integer('status_code').notNullable().index();
			table.integer('duration_ms').notNullable().defaultTo(0);
			table.integer('flow_duration_ms').nullable();
			table.string('client_ip', 128).nullable();
			table.string('user_id', 36).nullable();
			table.boolean('cache_hit').notNullable().defaultTo(false);
			table.text('error_message').nullable();
			table.text('request_summary').nullable();
			table.text('response_summary').nullable();
			table.text('trace').nullable();
			table.string('date_created', 64).notNullable().index();
		});
		created.push(APIM_TABLES.LOGS);
	}

	if (created.length > 0) {
		logger?.info(`[API Management] Created database tables: ${created.join(', ')}`);
	}
}

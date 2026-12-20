import crypto from 'node:crypto';
import { FORBIDDEN_PATH_SEGMENTS } from './constants.js';
import { deepClone, getByPath, isPlainObject } from './object-utils.js';

const SINGLE_EXPR_RE = /^\{\{\s*([a-zA-Z0-9_$.[\]-]+)\s*\}\}$/;
const INLINE_EXPR_RE = /\{\{\s*([a-zA-Z0-9_$.[\]-]+)\s*\}\}/g;

export interface TemplateContext {
	params?: Record<string, unknown>;
	query?: Record<string, unknown>;
	headers?: Record<string, unknown>;
	body?: unknown;
	auth?: Record<string, unknown> | null;
	subscription?: Record<string, unknown> | null;
	request?: Record<string, unknown>;
	api?: Record<string, unknown>;
	endpoint?: Record<string, unknown>;
	flow?: {
		result?: unknown;
		status?: number;
		duration_ms?: number;
	};
	[key: string]: unknown;
}

function resolveExpression(expr: string, context: TemplateContext): unknown {
	const trimmed = expr.trim();
	if (trimmed === 'now' || trimmed === '$now') {
		return new Date().toISOString();
	}
	if (trimmed === 'uuid' || trimmed === '$uuid') {
		return crypto.randomUUID();
	}
	if (trimmed === 'timestamp' || trimmed === '$timestamp') {
		return Date.now();
	}
	return getByPath(context, trimmed);
}

/**
 * Resolves mustache templates recursively across strings, arrays, and objects.
 * - A string containing ONLY `{{path}}` preserves the resolved value's exact type (object, array, number, boolean, null).
 * - A string mixing text and `{{path}}` interpolates values as strings.
 * - Completely declarative (no eval / Function execution).
 */
export function renderTemplate<T = unknown>(template: T, context: TemplateContext): unknown {
	if (typeof template === 'string') {
		const singleMatch = SINGLE_EXPR_RE.exec(template);
		if (singleMatch) {
			const resolved = resolveExpression(singleMatch[1]!, context);
			return resolved === undefined ? null : deepClone(resolved);
		}

		if (!template.includes('{{')) return template;

		return template.replace(INLINE_EXPR_RE, (_full, expr: string) => {
			const resolved = resolveExpression(expr, context);
			if (resolved === undefined || resolved === null) return '';
			if (typeof resolved === 'object') return JSON.stringify(resolved);
			return String(resolved);
		});
	}

	if (Array.isArray(template)) {
		return template.map((item) => renderTemplate(item, context));
	}

	if (isPlainObject(template)) {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(template)) {
			if (FORBIDDEN_PATH_SEGMENTS.has(k)) continue;
			out[k] = renderTemplate(v, context);
		}
		return out;
	}

	return template;
}

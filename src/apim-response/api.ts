import { defineOperationApi } from '@directus/extensions-sdk';
import { APIM_RESPONSE_MARKER } from '../shared/constants.js';
import type { ApimResponseEnvelope } from '../shared/types.js';

interface ApimResponseOptions {
	status_code?: number | string;
	content_type?: string;
	headers?: Record<string, unknown> | string | null;
	body?: unknown;
}

export default defineOperationApi<ApimResponseOptions>({
	id: 'apim-response',
	handler: (options) => {
		const parsedStatus = Number(options.status_code ?? 200);
		const statusCode =
			Number.isInteger(parsedStatus) && parsedStatus >= 100 && parsedStatus <= 599 ? parsedStatus : 200;

		const contentType =
			typeof options.content_type === 'string' && options.content_type.trim().length > 0
				? options.content_type.trim()
				: 'application/json';

		let rawHeaders: Record<string, unknown> | null = null;
		if (typeof options.headers === 'string' && options.headers.trim().length > 0) {
			try {
				const parsed = JSON.parse(options.headers);
				if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
					rawHeaders = parsed as Record<string, unknown>;
				}
			} catch {
				rawHeaders = null;
			}
		} else if (options.headers && typeof options.headers === 'object' && !Array.isArray(options.headers)) {
			rawHeaders = options.headers;
		}

		const headers: Record<string, string> = {};
		if (rawHeaders) {
			for (const [k, v] of Object.entries(rawHeaders)) {
				if (v !== undefined && v !== null) {
					headers[k] = String(v);
				}
			}
		}

		let body = options.body;
		if (typeof body === 'string' && contentType.includes('application/json')) {
			const trimmed = body.trim();
			if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
				try {
					body = JSON.parse(trimmed);
				} catch {
					// Keep string as-is if not valid JSON
				}
			}
		}

		const envelope: ApimResponseEnvelope = {
			[APIM_RESPONSE_MARKER]: true,
			status_code: statusCode,
			content_type: contentType,
			...(Object.keys(headers).length > 0 ? { headers } : {}),
			body: body ?? null,
		};

		return envelope;
	},
});

import { defineOperationApp } from '@directus/extensions-sdk';

export default defineOperationApp({
	id: 'apim-response',
	name: 'APIM HTTP Response',
	icon: 'http',
	description:
		'Return an explicit HTTP status code, custom headers, content type, and payload to the Directus API Management gateway.',
	overview: ({ status_code, content_type }) => [
		{
			label: 'Status Code',
			text: String(status_code ?? 200),
		},
		{
			label: 'Content-Type',
			text: String(content_type || 'application/json'),
		},
	],
	options: [
		{
			field: 'status_code',
			name: 'HTTP Status Code',
			type: 'integer',
			meta: {
				width: 'half',
				interface: 'select-dropdown',
				options: {
					allowOther: true,
					choices: [
						{ text: '200 OK', value: 200 },
						{ text: '201 Created', value: 201 },
						{ text: '202 Accepted', value: 202 },
						{ text: '204 No Content', value: 204 },
						{ text: '400 Bad Request', value: 400 },
						{ text: '401 Unauthorized', value: 401 },
						{ text: '403 Forbidden', value: 403 },
						{ text: '404 Not Found', value: 404 },
						{ text: '409 Conflict', value: 409 },
						{ text: '422 Unprocessable Entity', value: 422 },
						{ text: '429 Too Many Requests', value: 429 },
						{ text: '500 Internal Server Error', value: 500 },
					],
				},
			},
			schema: {
				default_value: 200,
			},
		},
		{
			field: 'content_type',
			name: 'Content-Type',
			type: 'string',
			meta: {
				width: 'half',
				interface: 'select-dropdown',
				options: {
					allowOther: true,
					choices: [
						{ text: 'application/json', value: 'application/json' },
						{ text: 'text/plain', value: 'text/plain' },
						{ text: 'text/html', value: 'text/html' },
						{ text: 'application/xml', value: 'application/xml' },
					],
				},
			},
			schema: {
				default_value: 'application/json',
			},
		},
		{
			field: 'headers',
			name: 'Response Headers (JSON)',
			type: 'json',
			meta: {
				width: 'full',
				interface: 'input-code',
				options: {
					language: 'json',
					placeholder: '{\n  "Cache-Control": "public, max-age=60",\n  "X-Custom-Header": "value"\n}',
				},
			},
		},
		{
			field: 'body',
			name: 'Response Body',
			type: 'json',
			meta: {
				width: 'full',
				interface: 'input-code',
				options: {
					language: 'json',
					placeholder: '{\n  "data": "{{$last}}"\n}',
					template: '{{$last}}',
				},
				note: 'Supports Directus mustache syntax such as {{$last}}, {{$trigger.body}}, or any prior operation key.',
			},
		},
	],
});

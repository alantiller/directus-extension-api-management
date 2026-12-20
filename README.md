# Directus Extension: API Management

[![npm version](https://img.shields.io/npm/v/directus-extension-api-management.svg)](https://www.npmjs.com/package/directus-extension-api-management)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://github.com/alantiller/directus-extension-api-management/blob/main/LICENSE)
[![Directus](https://img.shields.io/badge/Directus-12.7%2B-6644FF.svg)](https://directus.io)
[![CI](https://github.com/alantiller/directus-extension-api-management/actions/workflows/ci.yml/badge.svg)](https://github.com/alantiller/directus-extension-api-management/actions/workflows/ci.yml)

An **Azure API Management (APIM) + Logic Apps** inspired API Management Gateway bundle extension for **Directus 12** (built and verified for **Directus 12.7.0+**).

Expose clean, versioned, policy-protected REST endpoints backed directly by **Directus Flows**—complete with inbound & outbound field filtering, JSON schema validation, PII masking, payload transformation, consumer API keys, sliding-window rate limiting, direct trigger lockdown, OpenAPI 3.1 export, audit logging, and a Data Studio management module with a live Policy Trace Console.

---

## Why This Extension?

Directus Flows provide a powerful visual automation engine (similar to Azure Logic Apps), but exposing Flows directly as public APIs comes with limitations:
- Native webhook triggers live at UUID URLs (`/flows/trigger/<uuid>`) and only accept `GET` or `POST`.
- Native webhook responses default to `200 OK` without status-code mapping, input validation, field allow/denylisting, PII masking, API key subscriptions, or per-route rate limiting.
- Calling `/flows/trigger/<uuid>` directly bypasses gateway controls unless locked down.

This bundle packages four integrated extensions into a single Directus package:

| Extension Entry | Type | Purpose |
| :--- | :--- | :--- |
| `apim-gateway-hook` | Hook | Mounts the dynamic REST gateway router (`routes.custom.before`), optional `/flows/trigger/:id` direct-trigger lockdown guard (`routes.before`), and daily log pruning. Zero restarts required when adding or editing routes. |
| `apim-admin` | Endpoint | Administrator-only control-plane REST API at `/apim-admin/*` for managing APIs, Endpoints, Subscriptions, Logs, OpenAPI 3.1 export, and Live Policy Trace testing. |
| `apim-response` | Flow Operation | Custom **APIM HTTP Response** node you can drop into any Directus Flow to return an explicit HTTP status code (`201`, `404`, `422`, etc.), custom headers, content type, and response body. |
| `api-management` | Data Studio Module | Admin UI module in Directus Data Studio featuring Overview KPIs, an Azure APIM-style 4-stage Pipeline Editor (`Frontend -> Inbound -> Directus Flow -> Outbound`), API Keys manager, Test & Trace Console, OpenAPI 3.1 viewer, and Request Logs. |

---

## Installation

### Requirements
- **Directus `^12.0.0`** (tested against **Directus 12.7.0**)
- Self-hosted Directus (Docker or Node.js) — see the [Marketplace & Sandbox Note](#marketplace--sandbox-note) below.

### Option 1: Install from npm (Recommended)

In your Directus project directory:

```bash
npm install directus-extension-api-management
```

### Option 2: Directus Docker Image

Add the package in a custom `Dockerfile` extending the official Directus image:

```dockerfile
FROM directus/directus:12.7.0

USER root
RUN corepack enable
USER node

RUN pnpm install directus-extension-api-management
```

### Option 3: Self-Hosted Directus Marketplace

Because this extension is a **bundle** that mounts dynamic Express routes, manages its own database tables via Knex, and connects directly to Directus's in-process `FlowManager`, it runs outside Directus's `isolated-vm` sandbox. On self-hosted Directus instances, enable non-sandboxed registry extensions in your environment:

```env
MARKETPLACE_TRUST=all
```

Then search for **`directus-extension-api-management`** in **Settings → Marketplace**.

### Option 4: Build from Source / Local Extensions Folder

```bash
git clone https://github.com/alantiller/directus-extension-api-management.git
cd directus-extension-api-management
npm install
npm run build
npm run validate
```

Copy `package.json`, `README.md`, `LICENSE`, and `dist/` into `<directus-project>/extensions/directus-extension-api-management/` (or run `npm run link` for local development), then restart Directus.

Once installed, open **API Management** (`hub` icon) in the Directus Data Studio sidebar (visible to **Administrators**). Database tables (`apim_apis`, `apim_endpoints`, `apim_subscriptions`, `apim_logs`) are created automatically on startup across PostgreSQL, SQLite, MySQL, MariaDB, and MSSQL.

---

## Key Capabilities

### 1. Dynamic Custom REST Endpoints Bound to Directus Flows
- Group routes under versioned **APIs** (e.g. `Orders API` at `/api/v1/orders`) with shared global policies.
- Supports all HTTP methods (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`) and path templates using Express (`:orderId`) or OpenAPI (`{orderId}`) syntax with deterministic static-before-param precedence.
- Automatically blocks reserved Directus core prefixes (`/items`, `/admin`, `/auth`, `/flows`, `/users`, `/graphql`, `/mcp`, `/ai`, etc.).
- Supports **two Flow trigger types**:
  - **`operation` ("Another Flow") — Recommended:** Invoked in-process via Directus's `FlowManager.runOperationFlow()` with **no public webhook URL** exposed.
  - **`webhook` ("Webhook"):** Invoked via `FlowManager.runWebhookFlow()` (with automatic HTTP loopback fallback) and optional **Direct Trigger Lockdown** that blocks external calls to `/flows/trigger/<uuid>` with `403 Forbidden`.

### 2. Frontend Security & Traffic Control
- **Authentication Modes:** `none` (public), `api_key`, `directus_token`, `directus_role`, `api_key_or_token`, `api_key_and_token`, and `hmac_sha256` webhook signature verification.
- **Consumer API Keys / Subscriptions:** High-entropy keys (`apim_live_...`), stored strictly as SHA-256 hashes (verified with `crypto.timingSafeEqual`), accepted via `X-API-Key` or Azure-compatible `Ocp-Apim-Subscription-Key`, and automatically stripped before reaching your Flow. Supports per-API scoping, IP allowlists, expiration timestamps, monthly quotas, and instant key rotation.
- **Rate Limiting:** Sliding-window limits keyed by Client IP, Subscription Key, Directus User, or Global, emitting `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, and `Retry-After` on `429 Too Many Requests`.
- **IP Allowlist/Denylist & CORS:** Configurable at API and endpoint levels, with automatic `OPTIONS` preflight handling.

### 3. Inbound Filtering, Validation & Transformation
- **Input Field Filtering:** `allowlist` (pick only allowed fields) or `denylist` (strip forbidden fields like `is_admin` or `**.password`) on both JSON bodies and query parameters, supporting nested dot-paths and array wildcards (`items[].sku`). Hardened against prototype pollution (`__proto__`, `constructor`, `prototype` are always ignored).
- **Declarative Schema Validation:** Validate field types (`string`, `number`, `integer`, `boolean`, `object`, `array`), `required`, `nullable`, `min`/`max`, `minLength`/`maxLength`, `pattern`, `enum`, formats (`email`, `uuid`, `uri`, `date-time`), required headers/query params, allowed `Content-Type`s, max body size in bytes, and `strip_unknown_body_fields`—returning `400` or `422` before your Flow executes.
- **Conditional Reject Rules:** Declarative rules evaluating `body`, `query`, `headers`, `params`, `auth`, or `subscription` fields to short-circuit requests with custom HTTP status codes and error messages.
- **Payload Transformation:** Rename fields, inject dynamic context values (`{{params.id}}`, `{{headers.x-tenant}}`, `{{auth.user}}`, `{{subscription.name}}`, `{{now}}`, `{{uuid}}`), or define a custom `$trigger` payload template.

### 4. Outbound Filtering, PII Masking & Reshaping
- **Output Field Filtering:** `allowlist` or `denylist` on objects and arrays of objects, plus API-wide `outbound_strip_fields` (e.g. `**.password_hash`, `**.secret`).
- **PII Masking & Redaction:** Built-in masking styles: `email` (`al***@example.com`), `last4` (`************4242`), `partial` (`ab****yz`), `full` (`********`), and `hash` (`sha256:...`).
- **Payload Reshaping:** Extract nested data (`extract_path`), rename fields, and wrap responses in consistent envelopes (e.g. `{"status": "ok", "requestId": "{{request.id}}", "data": "{{flow.result}}"}`).
- **HTTP Status Code Mapping:** Explicit status codes via the bundled **APIM HTTP Response** Flow Operation, declarative `status_mapping` rules, or `null_result_status_code` (e.g. return `404` when a Flow returns `null`).
- **GET Response Caching & Mock Mode:** Bounded LRU TTL caching (`X-APIM-Cache: HIT/MISS`) and static mock responses for API-first prototyping.

### 5. OpenAPI 3.1, Live Policy Trace & Audit Logging
- **Auto-Generated OpenAPI 3.1 Spec:** Available per API at `GET <base_path>/openapi.json` (when enabled) and exportable from Data Studio.
- **Test & Policy Trace Console:** Execute requests directly inside Data Studio and inspect stage-by-stage timing, decisions, and payload transformations.
- **Request Logs:** Captures status codes, total & Flow latency, client IP, cache status, policy traces, and redacted request/response summaries in `apim_logs` with automatic daily retention cleanup.

---

## Quick Start Guide

1. **Create a Directus Flow** in **Settings → Flows**:
   - Choose trigger **Another Flow** (`operation`) so the Flow stays private behind APIM.
   - Set **Response Body** on the trigger to **Data of Last Operation** (`$last`).
   - Access incoming request data via `{{$trigger.params}}`, `{{$trigger.query}}`, `{{$trigger.headers}}`, `{{$trigger.body}}`, and `{{$trigger.context}}`.
   - *(Optional)* Add the **APIM HTTP Response** operation at the end of your Flow to control exact HTTP status codes (e.g. `201 Created`) and custom headers.
2. **Create an API** in **API Management → APIs & Endpoints** (e.g. `Orders API`, base path `/api/v1/orders`, default auth `Subscription API Key`).
3. **Register an Endpoint** (e.g. `POST /:tenant`), bind your Flow, configure **Inbound** validation/filtering and **Outbound** field filtering/PII masking, and save.
4. **Generate an API Key** in **API Management → API Keys & Subscriptions**.
5. **Test & Trace** inside **Test & Trace Console**, or invoke with `curl`:

```bash
curl -X POST http://localhost:8055/api/v1/orders/acme \
  -H "Content-Type: application/json" \
  -H "X-API-Key: apim_live_your_generated_key" \
  -d '{"email": "buyer@acme.io", "total": 99.50}'
```

---

## Policy Configuration Examples

### Inbound Validation Schema (Body)
```json
{
  "email": { "type": "string", "required": true, "format": "email" },
  "total": { "type": "number", "required": true, "min": 1 },
  "items": {
    "type": "array",
    "required": true,
    "min": 1,
    "items": {
      "type": "object",
      "properties": {
        "sku": { "type": "string", "required": true },
        "qty": { "type": "integer", "required": true, "min": 1 }
      }
    }
  }
}
```

### Inbound Inject Fields
```json
{
  "tenant_slug": "{{params.tenant}}",
  "requested_by": "{{auth.user}}",
  "subscription_name": "{{subscription.name}}",
  "received_at": "{{now}}"
}
```

### Outbound Response Wrap Template
```json
{
  "status": "ok",
  "requestId": "{{request.id}}",
  "data": "{{flow.result}}"
}
```

### Outbound Status Code Mapping Rules
```json
[
  { "name": "not-found", "path": "found", "operator": "eq", "value": false, "status_code": 404 },
  { "name": "created", "path": "created", "operator": "eq", "value": true, "status_code": 201 }
]
```

---

## Admin Control Plane Endpoints (`/apim-admin`)

All control-plane routes require Directus Administrator privileges (`req.accountability.admin === true`):

- `GET /apim-admin/overview` — KPIs, 24h stats, Flow engine status, recent logs
- `GET /apim-admin/flows` & `GET /apim-admin/roles` — Directus Flows & Roles metadata
- `GET|POST /apim-admin/apis`, `GET|PATCH|DELETE /apim-admin/apis/:id`, `GET /apim-admin/apis/:id/openapi`
- `GET|POST /apim-admin/endpoints`, `GET|PATCH|DELETE /apim-admin/endpoints/:id`
- `GET|POST /apim-admin/subscriptions`, `PATCH|DELETE /apim-admin/subscriptions/:id`, `POST /apim-admin/subscriptions/:id/rotate`
- `GET /apim-admin/openapi` — Combined OpenAPI 3.1 spec across all active APIs
- `POST /apim-admin/test` — Run a request through the live gateway with full Policy Execution Trace
- `GET|DELETE /apim-admin/logs`, `GET /apim-admin/logs/:id`
- `POST /apim-admin/reload` — Reload route/subscription snapshot and clear response cache

---

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PUBLIC_URL` | `http://localhost:8055` | Used as `servers[0].url` in generated OpenAPI 3.1 specifications. |
| `APIM_CACHE_TTL_MS` | `15000` | In-memory route/subscription snapshot TTL (ms) for multi-instance Directus deployments. Local writes reload immediately. |
| `APIM_LOG_RETENTION_DAYS` | `30` | Days to retain entries in `apim_logs` during the daily `03:00` cleanup schedule. |
| `APIM_LOOPBACK_HOST` | `127.0.0.1` | Hostname used if webhook HTTP loopback fallback is required. |

---

## Marketplace & Sandbox Note

Directus's public Marketplace only lists sandboxed extensions by default (`sandbox.enabled: true`). Because an API Management gateway requires Express middleware registration, Knex schema management, and Directus `FlowManager` integration, this extension is distributed as a non-sandboxed bundle for self-hosted Directus instances (via `npm install` or `MARKETPLACE_TRUST=all`).

---

## Development & Release

```bash
npm run typecheck   # Strict TypeScript check
npm test            # Vitest unit & integration suite
npm run build       # Compile dist/app.js & dist/api.js
npm run validate    # Validate extension manifest via @directus/extensions-sdk
```

Publishing automatically runs `prepublishOnly` (`typecheck` → `test` → `build` → `validate`) before uploading to npm.

## License

[MIT](./LICENSE) © 2026 [Alan Tiller](https://github.com/alantiller)

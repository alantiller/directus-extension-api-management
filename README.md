# Directus Extension: API Management (`directus-extension-api-management`)

An **Azure API Management (APIM) + Logic Apps** inspired API Management Gateway bundle extension for **Directus 12.7.0+**.

Expose clean, versioned, policy-protected REST endpoints backed directly by **Directus Flows**—complete with inbound & outbound field filtering, schema validation, PII masking, payload transformation, consumer API keys, sliding-window rate limiting, direct trigger lockdown, OpenAPI 3.1 generation, audit logging, and a Data Studio management module with a live Policy Trace Console.

---

## Why This Extension?

Directus Flows are a powerful visual automation engine (like Azure Logic Apps), but exposing them directly as APIs has gaps:
- Webhook triggers live at UUID URLs (`/flows/trigger/<uuid>`) and only accept `GET` or `POST`.
- Webhook responses default to `200 OK` with no built-in status code mapping, schema validation, payload filtering, PII masking, API key management, or rate limiting.
- Calling `/flows/trigger/<uuid>` bypasses custom gateway controls unless locked down.

This bundle solves all of those inside a single Directus 12.7.0 extension bundle:

| Extension Entry | Type | Purpose |
| :--- | :--- | :--- |
| `apim-gateway-hook` | Hook | Mounts the dynamic REST gateway router (`routes.custom.before`), optional `/flows/trigger/:id` direct-trigger lockdown guard (`routes.before`), and daily log pruning. Zero restarts required when adding or editing routes. |
| `apim-admin` | Endpoint | Administrator-only control-plane REST API at `/apim-admin/*` for managing APIs, Endpoints, Subscriptions, Logs, OpenAPI export, and Live Policy Trace testing. |
| `apim-response` | Flow Operation | Custom **APIM HTTP Response** node you can drop into any Directus Flow to return an explicit HTTP status code (`201`, `404`, `422`, etc.), custom headers, content type, and response body. |
| `api-management` | Data Studio Module | Admin UI module in Directus Data Studio featuring Overview KPIs, Azure APIM-style 4-stage Pipeline Editor (`Frontend -> Inbound -> Directus Flow -> Outbound`), API Keys manager, Test & Trace Console, OpenAPI 3.1 viewer, and Request Logs. |

---

## Key Capabilities

### 1. Dynamic Custom REST Endpoints Bound to Directus Flows
- Organize endpoints under versioned **APIs** (e.g. `Orders API` at `/api/v1/orders`) with global policies.
- Supports all HTTP methods (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`) and route templates with Express (`:orderId`) or OpenAPI (`{orderId}`) path parameters.
- Automatically blocks reserved Directus core prefixes (`/items`, `/admin`, `/auth`, `/flows`, `/users`, `/graphql`, `/mcp`, `/ai`, etc.).
- Supports **two Flow trigger types**:
  - **`operation` ("Another Flow") — Recommended:** Executes directly in-process via Directus 12.7.0's `FlowManager.runOperationFlow()` with **no public webhook URL** at all.
  - **`webhook` ("Webhook"):** Executes via `FlowManager.runWebhookFlow()` (with automatic HTTP loopback fallback) and optional **Direct Trigger Lockdown** that blocks external calls to `/flows/trigger/<uuid>` with `403 Forbidden`.

### 2. Frontend Security & Traffic Management
- **Authentication Modes:** `none` (public), `api_key`, `directus_token`, `directus_role`, `api_key_or_token`, `api_key_and_token`, and `hmac_sha256` webhook signature verification.
- **Consumer API Keys / Subscriptions:** Generate high-entropy keys (`apim_live_...`), stored as SHA-256 hashes (verified with `crypto.timingSafeEqual`), accepted via `X-API-Key` or Azure-compatible `Ocp-Apim-Subscription-Key`, automatically stripped before reaching your Flow. Supports API scoping, expiration, IP allowlists, monthly quotas, and key rotation.
- **Rate Limiting:** Sliding-window rate limits keyed by Client IP, Subscription Key, Directus User, or Global, emitting `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, and `Retry-After` on `429 Too Many Requests`.
- **IP Allowlist/Denylist & Per-API/Endpoint CORS** (including automatic `OPTIONS` preflight handling).

### 3. Inbound Filtering, Validation & Transformation
- **Input Field Filtering:** `allowlist` (pick only safe fields) or `denylist` (strip forbidden fields like `is_admin` or `**.password`) on both JSON bodies and query parameters, with dot-path and array wildcard support (`items[].sku`).
- **Declarative Schema Validation:** Validate types, required fields, formats (`email`, `uuid`, `uri`, `date-time`), min/max bounds, regex patterns, enums, required headers/query params, allowed content-types, and max body byte size—returning `400` or `422` before the Flow runs.
- **Conditional Reject Rules:** Declarative rules on headers, query, body, params, auth, or subscription metadata.
- **Payload Transformation:** Rename fields, inject dynamic context fields (`{{params.id}}`, `{{headers.x-tenant}}`, `{{auth.user}}`, `{{subscription.name}}`, `{{now}}`, `{{uuid}}`), or build a completely custom `$trigger` payload template.

### 4. Outbound Filtering, PII Masking & Transformation
- **Output Field Filtering:** `allowlist` or `denylist` on objects and arrays of objects, plus API-wide `outbound_strip_fields` (e.g. `**.password_hash`, `**.secret`).
- **PII Masking & Redaction:** Mask fields using `email` (`al***@example.com`), `last4` (`************4242`), `partial`, `full` (`********`), or `hash` (`sha256:...`).
- **Payload Reshaping:** Extract nested paths (`extract_path`), rename fields, wrap responses in standard envelopes (`{"status": "ok", "requestId": "{{request.id}}", "data": "{{flow.result}}"}`).
- **HTTP Status Code Mapping:** Explicit status via the bundled **APIM HTTP Response** Flow Operation, declarative status mapping rules, or `null_result_status_code` (e.g. `404` when a Flow returns `null`).
- **GET Response Caching & Mock Responses:** In-memory LRU TTL caching (`X-APIM-Cache: HIT/MISS`) and static mock responses for API-first prototyping.

### 5. Developer Experience
- **Auto-Generated OpenAPI 3.1 Spec** per API (`GET <base_path>/openapi.json` when enabled) and combined export in Data Studio.
- **Live Test & Policy Trace Console** in Data Studio showing stage-by-stage timing, decisions, and payload previews.
- **Audit Logging** to `apim_logs` (auto-bootstrapped via Knex across PostgreSQL, SQLite, MySQL, MariaDB, and MSSQL) with header redaction and automatic daily log retention cleanup.

---

## Installation (Directus 12.7.0+)

### 1. Build from Source
```bash
npm install
npm run build
npm run validate
```

### 2. Deploy into Directus
Copy the extension package (containing `package.json` and `dist/`) into your Directus `extensions/` folder:

```text
<directus-project>/
└── extensions/
    └── directus-extension-api-management/
        ├── package.json
        ├── README.md
        └── dist/
            ├── api.js
            └── app.js
```

Or link it during local development:
```bash
npm run link
```

Restart Directus, enable the **API Management** bundle in **Settings → Extensions** (if not enabled automatically), and open **API Management** from the left sidebar (visible to Administrators).

---

## Quick Start Guide

1. **Create a Directus Flow** in **Settings → Flows**:
   - Choose trigger **Another Flow** (`operation`) — keeps the Flow private behind APIM!
   - Set **Response Body** on the trigger to **Data of Last Operation** (`$last`).
   - Read incoming data via `{{$trigger.params}}`, `{{$trigger.query}}`, `{{$trigger.headers}}`, and `{{$trigger.body}}`.
   - *(Optional)* Add the **APIM HTTP Response** operation at the end of your Flow to control exact HTTP status codes (e.g. `201 Created`) and custom response headers.
2. **Create an API** in the **API Management** module (e.g. `Orders API`, base path `/api/v1/orders`, auth `Subscription API Key`).
3. **Register an Endpoint** (e.g. `POST /:tenant`), bind your Flow, configure **Inbound** validation/filtering and **Outbound** field filtering/PII masking, and save.
4. **Generate an API Key** in **API Keys & Subscriptions**.
5. **Test & Trace** directly in **Test & Trace Console**, or call it with `curl`:

```bash
curl -X POST http://localhost:8055/api/v1/orders/acme \
  -H "Content-Type: application/json" \
  -H "X-API-Key: apim_live_your_generated_key" \
  -d '{"email": "buyer@acme.io", "total": 99.50}'
```

---

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PUBLIC_URL` | `http://localhost:8055` | Used as the `servers[0].url` in generated OpenAPI 3.1 specifications. |
| `APIM_CACHE_TTL_MS` | `15000` | In-memory route/subscription snapshot TTL (ms) for multi-instance Directus deployments. Local writes reload immediately. |
| `APIM_LOG_RETENTION_DAYS` | `30` | Number of days to retain rows in `apim_logs` during the daily `03:00` cleanup schedule. |
| `APIM_LOOPBACK_HOST` | `127.0.0.1` | Hostname used if webhook HTTP loopback fallback is needed. |

---

## Development & Testing

```bash
npm run typecheck   # Strict TypeScript check
npm test            # Vitest unit & integration test suite
npm run build       # Build Directus app & api bundles
npm run validate    # Validate extension manifest & bundle via @directus/extensions-sdk
```

## License

MIT

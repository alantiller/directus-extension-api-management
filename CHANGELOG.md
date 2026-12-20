# Changelog

All notable changes to `directus-extension-api-management` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-20

### Added
- **Dynamic APIM Gateway Hook (`apim-gateway-hook`)**:
  - Mounts custom versioned REST endpoints across all HTTP methods (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`) via `routes.custom.before` with live hot-reloading and reserved Directus core prefix protection.
  - Direct in-process Directus 12.7.0 `FlowManager` integration for private `operation` ("Another Flow") triggers and `webhook` triggers (with automatic HTTP loopback fallback).
  - Optional `routes.before` Direct Trigger Guard to block external calls to `/flows/trigger/<uuid>` for APIM-managed webhook flows.
  - Cross-database Knex auto-bootstrapping for `apim_apis`, `apim_endpoints`, `apim_subscriptions`, and `apim_logs`, plus scheduled daily log retention cleanup.
- **Inbound & Outbound Policy Engine**:
  - Frontend policies: CORS + automatic `OPTIONS` preflight, IP allowlist/denylist, sliding-window rate limiting (`X-RateLimit-*` and `Retry-After`), and 7 auth modes (`none`, `api_key`, `directus_token`, `directus_role`, `api_key_or_token`, `api_key_and_token`, `hmac_sha256`).
  - Consumer API keys / subscriptions hashed with SHA-256 (`X-API-Key` and Azure-compatible `Ocp-Apim-Subscription-Key`), API scoping, IP allowlists, expiration, monthly quotas, and one-click key rotation.
  - Inbound policies: header transforms, declarative JSON schema validation (`400`/`422`), allowlist/denylist field filtering on body and query (dot-paths, `items[].field`, `**.secret`), conditional reject rules, field rename/inject, and custom `$trigger` payload templates.
  - Outbound policies: nested path extraction, allowlist/denylist filtering on objects and arrays, API-wide stripped fields, PII masking (`email`, `last4`, `partial`, `full`, `hash`), response envelope wrapping, status code mapping, GET LRU response caching, and mock responses.
- **Bundled Flow Operation (`apim-response`)**:
  - Custom **APIM HTTP Response** Flow node allowing Directus Flows to return explicit HTTP status codes, custom response headers, content types, and JSON/text payloads.
- **Admin Control Plane (`apim-admin`) & Data Studio Module (`api-management`)**:
  - Admin-only `/apim-admin/*` API and Vue 3 Data Studio module with Overview KPIs, 4-stage Azure APIM-style Pipeline Editor, Subscriptions manager, Live Test & Policy Trace Console, OpenAPI 3.1 viewer/exporter, and Request Logs inspector.

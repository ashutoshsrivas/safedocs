# Architecture

## Components

| Component | Technology | Responsibility |
| --- | --- | --- |
| Web app (`web/`) | Next.js 16 App Router, React 19, TypeScript, Tailwind CSS 4 | Staff portal, template designer, public verification, REST API |
| Database | PostgreSQL 16, Drizzle ORM, SQL migrations in `web/drizzle/` | Users, sessions, templates and versions, batches, documents, audit log |
| Worker | In-process, started from `instrumentation.ts` | Renders PDFs and anchors them on the ledger; restart-safe, multi-instance safe (`FOR UPDATE SKIP LOCKED`) |
| PDF engine | pdf-lib + fontkit | Template → PDF with vector QR codes, tables, images, custom fonts; label sheets; merging |
| File store | Local disk or S3, AES-256-GCM | Issued PDFs and scans |
| Ledger client | `@hyperledger/fabric-gateway` over gRPC/TLS | Submit/evaluate with peer failover |
| Chaincode | Node.js, fabric-contract-api 2.5, run as a service | Document registry rules |
| Network | Fabric 2.5.16 LTS, Fabric CA 1.5.22 | 3 Raft orderers, 2 peers (LevelDB, history DB), 2 CAs |

## Code layout (`web/src`)

```
app/
  (public)/            landing + /verify/[id] (public)
  (auth)/login         sign-in with TOTP step
  (staff)/             dashboard, issue, upload, batches, documents, templates, users, audit, network, account
  (editor)/templates/[id]   full-screen template designer
  api/                 REST route handlers (thin: validate → service → JSON)
  v/[id]               short QR link → /verify/[id]
components/            UI primitives, designer, verification seal, shell
lib/                   shared code (constants, template schema/presets/placeholders, client API)
server/                server-only code
  auth/                passwords (scrypt), sessions, TOTP, page guards
  db/                  Drizzle schema + pool + migrator
  ledger/              Ledger interface, Fabric gateway client, dev ledger
  pdf/                 renderer, label sheets, scan intake
  services/            business logic (batches, documents, templates, verify, exports, users, audit)
  jobs/worker.ts       generation + anchoring pipeline
  security/            crypto, rate limiting, request metadata
  http/route.ts        route wrapper: auth, RBAC, CSRF, rate limits, error mapping
proxy.ts               per-request CSP nonce, early sign-in redirect
instrumentation.ts     migrations, bootstrap admin, worker start
```

## Document pipeline

```
QUEUED ──render PDF + QR──► GENERATING ──encrypt, store, SHA-256──► STORED ──IssueDocuments (≤50/tx)──► ANCHORING ──► ANCHORED
   ▲                                     (uploads start here: STORED)                                       │
   └────────────── retry with exponential backoff (6 attempts) ── FAILED ◄──────── permanent rejection ─────┘
```

* Each state change is a database row update, so a crash or restart resumes where it stopped.
* A batch transaction is atomic. If the chaincode rejects one record, the worker submits that chunk one by one, so a
  single bad document cannot block the rest.
* A submit whose commit status is unknown (timeout) is reconciled before being retried: the worker queries the
  ledger by ID and accepts the existing record when its fingerprint matches. Nothing is ever registered twice.
* Downloads include only documents in the ANCHORED state, so a QR code is never handed out for an unregistered document.

## Chaincode interface

| Transaction | Type | Notes |
| --- | --- | --- |
| `IssueDocument(recordJson)` / `IssueDocuments(recordsJson)` | submit | issuer only; ≤100 per batch; unique IDs and file hashes |
| `RevokeDocument(id, reason, revokedBy)` | submit | issuer only; permanent |
| `QueryDocument(id)` / `QueryByHash(hash)` / `QueryBySubject(ref)` | evaluate | `{found, record}` |
| `GetDocumentHistory(id)` | evaluate | every version with transaction IDs and timestamps |
| `Ping()` | evaluate | identity and permission check for the status page |

Errors start with a stable code (`INVALID_ARGUMENT`, `FORBIDDEN`, `DOCUMENT_EXISTS`, `HASH_EXISTS`, `NOT_FOUND`,
`ALREADY_REVOKED`) that the app maps to user-facing messages.

## Public API

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `GET /api/verify/{id}` | public, rate-limited | Full verification result as JSON (for employer/HR integrations) |
| `POST /api/verify/hash` `{fileHash}` | public, rate-limited | Find a document by its SHA-256 |
| `GET /api/verify/{id}/file` | public, rate-limited | Archived PDF, re-checked against the ledger before it is served |
| `GET /api/health` | public | `{status, database, ledger}` for monitors |

Staff endpoints (`/api/templates`, `/api/batches`, `/api/documents`, `/api/users`, …) use the session cookie and
role permissions. See the route files under `web/src/app/api` for request shapes; every body is validated with Zod.

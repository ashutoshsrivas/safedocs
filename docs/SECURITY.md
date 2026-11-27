# Security model

## What the blockchain guarantees

For every document the ledger stores, signed by the university's Fabric identity and replicated to every peer:

| On-chain field | Purpose |
| --- | --- |
| `id` | Public document ID (80 random bits, not guessable or enumerable) |
| `fileHash` | SHA-256 of the exact PDF issued or scanned. Any edit to the file changes it. |
| `metadataHash` | SHA-256 of the canonical JSON of the document's data (name, enrollment number, programme, marks…). Proves the details shown on the verification page were not changed in the database. |
| `subjectRef` | HMAC-SHA256 of the enrollment number with a secret pepper: links one student's records without putting personal data on-chain |
| `issuer` | MSP ID and certificate ID of the client that issued it |
| `status`, `revocation` | Revocation is a new ledger transaction; history is permanent |

No names, marks or files are written on-chain (India's DPDP Act 2023; the right to erasure stays possible off-chain).
Ledger history makes back-dating or silent edits detectable: each change is a signed, ordered transaction.

## Verification never trusts the database alone

The public result comes from the live ledger. The server additionally re-hashes the stored file and the stored
metadata and compares them with the on-chain values. If the database or file store was altered, the page says
**"This record failed its integrity checks"** and hides the details. If the ledger is unreachable, it shows no result
rather than an unverified one. Verifiers can hash their own copy in the browser (Web Crypto); the file is never
uploaded.

## Access control

* **Chaincode (ABAC)**: issue/revoke require the caller's MSP in `SAFEDOCS_ISSUER_MSPS` **and** the X.509
  attribute `safedocs.role=issuer`, which only the CA admin can grant. Reads are limited to channel members.
* **Fabric network**: mutual TLS between all nodes; NodeOUs separate admin/peer/orderer/client; Raft ordering with 3
  nodes; every host port bound to `127.0.0.1`; chaincode reachable only on the private Docker network; CA and
  enrollment secrets are random and stored mode 600.
* **Application roles**: Administrator (users, revocation, audit, network), Issuer (templates, generate, upload),
  Viewer (read-only). Checked on every API call and page.

## Application hardening

| Area | Control |
| --- | --- |
| Passwords | scrypt (N=2¹⁵, r=8), 12+ characters, timing-safe comparison, dummy hash for unknown emails |
| Sign-in | 5 failures lock the account for 15 minutes; IP rate limits; audit of every success and failure |
| Two-factor | TOTP (RFC 6238) with replay protection; required for chosen roles (`MFA_REQUIRED_ROLES`) |
| Sessions | 256-bit random token in an `__Host-` cookie (HttpOnly, Secure, SameSite=Lax); only its SHA-256 is stored; idle and absolute expiry; password change or role change signs out other sessions |
| CSRF | Origin check on every state-changing request plus SameSite cookies |
| XSS | Per-request nonce Content-Security-Policy with `strict-dynamic`; React escaping; no user HTML rendered |
| Clickjacking | `frame-ancestors 'none'` (PDF endpoints allow same-origin framing only) |
| Transport | HTTPS only (Caddy + Let's Encrypt), HSTS preload, TLS 1.2+ |
| Files at rest | AES-256-GCM per file (HKDF-derived key), on top of encrypted EBS or S3 SSE; integrity re-checked against the ledger before every download |
| Uploads | Magic-byte sniffing (PDF/JPEG/PNG only), parsed with pdf-lib, page/size limits, encrypted PDFs refused, duplicate files refused |
| CSV exports | Formula-injection neutralised |
| Specimens | Template previews carry a "SPECIMEN — NOT VALID" watermark and are never stored or registered |
| Audit | Append-only audit log of sign-ins, user changes, template saves, issuance, downloads, revocations |
| Containers | Non-root, read-only root filesystem, all capabilities dropped, `no-new-privileges`, log rotation |
| Config | Validated at start-up; the development ledger is refused in production; secrets never logged |

## Operational responsibilities

* Store `deploy/.env`, `blockchain/network/.secrets/` and backups in a secrets manager / Object-Locked S3.
* Keep SSH closed to the world (or use SSM). Rotate staff accounts when people leave.
* Review the audit log monthly, and every revocation.
* Keep the instance patched (unattended-upgrades is enabled) and rebuild images monthly for base-image fixes.
* The 3 orderers on one host tolerate a crashed process, not a lost host. For high availability, place nodes on
  separate instances and Availability Zones, and add an independent organisation for third-party endorsement.

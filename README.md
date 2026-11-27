# SafeDocs

Blockchain-anchored marksheets and degrees for **Graphic Era (Deemed to be University)**.

Staff design document templates, generate thousands of marksheets or degrees from a CSV, or register scanned
paper originals. Every document gets a unique ID, a verification link and a QR code, and its SHA-256 fingerprint is
written to a permissioned **Hyperledger Fabric** blockchain. Anyone can verify a document in seconds by scanning the
QR code, typing the ID, or dropping the PDF onto the public verification page.

```
                ┌──────────────────────────────────────────── EC2 host ────────────────────────────────────────────┐
  Browser ──443─┤ Caddy (auto-HTTPS) ──► Next.js web (UI + API + worker) ──► PostgreSQL (register, users, audit)  │
  (staff,       │                               │        │                                                       │
   verifiers)   │                               │        └──► Encrypted file store (EBS or S3, AES-256-GCM)       │
                │                               ▼ gRPC/TLS (Fabric Gateway, signed by an X.509 issuer identity)   │
                │   ┌──────────── docker network safedocs_fabric (no public ports) ─────────────┐               │
                │   │ peer0.geu ◄─gossip─► peer1.geu      orderer0 ─ orderer1 ─ orderer2 (Raft) │               │
                │   │      └──── safedocs chaincode (CCaaS) ────┘      ca-geu   ca-orderer       │               │
                │   └────────────────────────────────────────────────────────────────────────────┘               │
                └──────────────────────────────────────────────────────────────────────────────────────────────────┘
```

| Folder | What it is |
| --- | --- |
| [`web/`](web) | Next.js 16 app (App Router): staff portal, template designer, public verification site, REST API, background worker |
| [`blockchain/chaincode/safedocs`](blockchain/chaincode/safedocs) | TypeScript chaincode: issue, batch issue, revoke, query, history, attribute-based access control |
| [`blockchain/network`](blockchain/network) | Fabric 2.5 LTS network: 3 Raft orderers, 2 peers, 2 CAs, scripts for up/channel/deploy/backup |
| [`deploy/`](deploy) | Production Docker Compose (Postgres + app + Caddy), EC2 bootstrap, secrets and backup scripts |
| [`docs/`](docs) | [Architecture](docs/ARCHITECTURE.md), [EC2 deployment](docs/DEPLOYMENT.md), [Security](docs/SECURITY.md) |

## What it does

**Generated documents**
1. Pick a template (classic degree, modern degree, semester marksheet, or blank) and adjust it in the visual designer:
   drag-and-drop text, data fields, logos, signatures, seals, background artwork, marks tables, the verification QR,
   uploaded TTF/OTF fonts. Every save is a new immutable template version.
2. Add students one at a time or upload a CSV (one row per student, or one row per student per subject for marksheets).
   The file is validated row by row before anything is created.
3. SafeDocs renders each PDF with its own QR code, encrypts and stores it, and writes its fingerprint to the blockchain
   in batched transactions.
4. Download everything at once: a ZIP of PDFs with a manifest, a single print-ready PDF, a CSV of links and hashes, or
   QR codes only.

**Scanned originals**
1. Drop PDFs/JPEGs/PNGs (file names like `GE21CS0045_Aarav_Sharma.pdf` fill in the details; a CSV can fill the rest).
2. Each scan is stored byte-for-byte, fingerprinted and registered on the blockchain.
3. Download the QR codes (PNG + SVG), a printable A4 QR sticker sheet, and a CSV of verification links to attach to
   the paper originals.

**Verification** (public, no account): the page shows a seal and five checks, all made against the live ledger:
the record exists, the university's identity signed it, the displayed details match the on-chain fingerprint, the
archived file matches the on-chain fingerprint, and it has not been revoked. Verifiers can check the PDF they were
given; it is fingerprinted in their browser and never uploaded.

## Run it locally (5 minutes, no blockchain needed)

Requirements: Node.js 22.12+ and PostgreSQL 14+.

```bash
cd web
npm install
createdb safedocs_dev
cp .env.example .env.local   # then edit: see below
npm run dev                  # http://localhost:3000
```

Minimum `.env.local` for development (uses the **development ledger**, a local file that imitates the chaincode;
it is refused in production):

```bash
APP_URL=http://localhost:3000
DATABASE_URL=postgres://localhost:5432/safedocs_dev
SESSION_SECRET=<openssl rand -base64 36>
STORAGE_ENCRYPTION_KEY=<openssl rand -base64 32>
HASH_PEPPER=<openssl rand -base64 36>
BOOTSTRAP_ADMIN_EMAIL=admin@safedocs.test
BOOTSTRAP_ADMIN_PASSWORD=<a password, at least 12 characters>
LEDGER_DRIVER=dev
STORAGE_LOCAL_DIR=./.data/files
```

Migrations run automatically on start and the first administrator is created from `BOOTSTRAP_ADMIN_*`
(they must change the password at first sign-in).

Checks: `npm run typecheck`, `npm run lint`, `npm test` (web), and `npm test` in `blockchain/chaincode/safedocs`.

## Production

Follow [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). In short, on an Ubuntu 24.04 EC2 instance:

```bash
sudo ./deploy/scripts/ec2-bootstrap.sh                       # Docker, firewall, updates
cd blockchain/network && ./network.sh all                    # Fabric network + chaincode + app identity
./network.sh export-identity --uid 1001:1001                 # readable by the web container
cd ../../deploy && cp .env.example .env && ./scripts/generate-secrets.sh   # then edit DOMAIN, APP_URL, …
docker compose up -d --build                                 # Postgres + web + Caddy (HTTPS)
```

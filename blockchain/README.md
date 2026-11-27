# SafeDocs blockchain (Hyperledger Fabric 2.5 LTS)

This folder holds the permissioned ledger behind SafeDocs, Graphic Era's registry for marksheets and degrees. It contains two parts:

- **`chaincode/safedocs/`**: the TypeScript smart contract (`DocumentContract`). It stores only hashes and references, never personal data.
- **`network/`**: Docker Compose definitions and `network.sh`, which build and run the network on a single Ubuntu EC2 host.

Versions: Fabric **2.5.16** (peers, orderers, CLI) and Fabric CA **1.5.22**. Both tags were checked on Docker Hub and on GitHub releases.

---

## Topology

```
                         EC2 host (Ubuntu, Docker)
 ┌──────────────────────────────────────────────────────────────────────────┐
 │  docker network "safedocs_fabric" (private bridge)                        │
 │                                                                           │
 │   ┌────────────────┐   ┌────────────────┐   ┌────────────────┐            │
 │   │ orderer0       │◄─►│ orderer1       │◄─►│ orderer2       │  Raft      │
 │   │ :7050 adm:7053 │   │ :8050 adm:8053 │   │ :9050 adm:9053 │  (OrdererMSP)
 │   └───────▲────────┘   └───────▲────────┘   └───────▲────────┘            │
 │           │ deliver / broadcast (TLS)                │                    │
 │   ┌───────┴────────┐  gossip   ┌────────────────┐                         │
 │   │ peer0.geu      │◄────────► │ peer1.geu      │   GraphicEraMSP         │
 │   │ :7051 LevelDB  │           │ :8051 LevelDB  │   (history DB on)       │
 │   └───────┬────────┘           └───────┬────────┘                         │
 │           └──────────┬─────────────────┘                                  │
 │                      ▼ grpc (ccaas)                                       │
 │              ┌──────────────────────┐      ┌──────────┐  ┌────────────┐   │
 │              │ safedocs-chaincode   │      │ ca_geu   │  │ ca_orderer │   │
 │              │ :9999 (no host port) │      │ :7054    │  │ :9054      │   │
 │              └──────────────────────┘      └──────────┘  └────────────┘   │
 │                                                                           │
 │   SafeDocs web app (separate compose project, joins safedocs_fabric) ────►│ peer0 / peer1 :7051/:8051
 └──────────────────────────────────────────────────────────────────────────┘
   Host ports are bound to 127.0.0.1 only. Nothing above is reachable from the internet.
```

| Component | Hostname (docker network) | Host port (127.0.0.1) | Operations/metrics |
|---|---|---|---|
| CA GraphicEra (`ca-geu`) | `ca.geu.safedocs.internal` / `ca_geu` | 7054 | 17054 |
| CA orderer (`ca-orderer`) | `ca.safedocs.internal` / `ca_orderer` | 9054 | 19054 |
| orderer0 | `orderer0.safedocs.internal` | 7050, admin 7053 | 9443 |
| orderer1 | `orderer1.safedocs.internal` | 8050, admin 8053 | 9444 |
| orderer2 | `orderer2.safedocs.internal` | 9050, admin 9053 | 9445 |
| peer0 | `peer0.geu.safedocs.internal` | 7051 | 9446 |
| peer1 | `peer1.geu.safedocs.internal` | 8051 | 9447 |
| chaincode | `safedocs-chaincode` | none (internal 9999) | none |

- **Channel:** `safedocs`. There is no system channel; it is created through the channel participation API. Anchor peers (both peers) are encoded in the genesis block.
- **Chaincode:** `safedocs`, run as a service (ccaas builder shipped in the peer image). The default endorsement policy is `OR('GraphicEraMSP.peer')`.
- **Ordering:** 3-node etcdraft. One orderer can fail with no impact. Blocks are cut every 1 s or every 100 transactions.

---

## Security model

| Layer | Control |
|---|---|
| Network exposure | Every published port binds to `127.0.0.1`. The chaincode container publishes no port. The web app reaches the peers over the private `safedocs_fabric` bridge. Keep the EC2 security group closed except for 80/443 on the web front end and SSH. |
| Transport | TLS on every peer, orderer, Raft cluster link, CA and orderer admin endpoint. The orderer admin endpoint requires mutual TLS. Server certificates carry SANs for the docker hostname and `localhost`. |
| Identity | Two Fabric CAs, one per organisation. All certificates come from these CAs. NodeOUs are enabled, so policies tell `admin`, `peer`, `orderer` and `client` apart by certificate OU. The org MSP folders used in the channel config hold public certificates only. |
| Secrets | The CA bootstrap passwords and every enrollment secret are random values from `openssl rand -hex 20`. They are kept in `network/.secrets/` (dir 700, files 600) and never in Git, compose files, `docker inspect` or `.env`. The rendered CA config is chmod 600. |
| Authorisation (ABAC) | `IssueDocument(s)` and `RevokeDocument` require both of these, or the call fails with `FORBIDDEN:`: **(1)** the caller's MSP is listed in `SAFEDOCS_ISSUER_MSPS` (default `GraphicEraMSP`), **(2)** the caller's enrollment certificate carries `safedocs.role=issuer`. Only the `safedocs-app` identity is registered with that attribute. Org admins and peers cannot issue. Reads are open to channel members. |
| Data minimisation | The ledger stores SHA-256 hashes (file, metadata, subject), the document kind, the source, references and timestamps. The contract rejects unknown fields, so names or marks cannot reach the ledger even by mistake. |
| Integrity | Values are serialised as deterministic JSON (sorted keys), so all endorsing peers produce identical write sets. Each file hash may be registered only once, and each document id only once. Revocations append to the key history and never overwrite it. |
| Containers | `restart: unless-stopped`, `no-new-privileges`, and rotated json-file logs. Peer and orderer crypto is mounted read-only. The chaincode container is read-only with all capabilities dropped, runs as a non-root user, and is never pulled from a registry. |

### On-ledger record

The record is stored under the composite key `document`,`[id]`. Two indexes sit beside it: `hash`,`[fileHash]` → id, and `subject~doc`,`[subjectRef,id]`.

```json
{
  "schemaVersion": 1, "id": "GEU-2026-000001",
  "fileHash": "<sha256 hex>", "hashAlgorithm": "SHA-256", "metadataHash": "<sha256 hex>",
  "kind": "MARKSHEET|DEGREE|PROVISIONAL|DIPLOMA|CERTIFICATE|TRANSCRIPT|OTHER",
  "source": "GENERATED|UPLOADED", "subjectRef": "<sha256 hex>",
  "batchId": null, "templateId": null, "supersedes": null,
  "status": "ACTIVE|REVOKED",
  "issuer": { "mspId": "GraphicEraMSP", "clientId": "x509::/OU=client/.../CN=safedocs-app::..." },
  "issuedBy": "<app user id>", "issuedAt": "<tx timestamp ISO>", "issueTxId": "<tx id>",
  "revocation": null | { "reason": "...", "revokedBy": "...", "revokedAt": "...", "txId": "..." }
}
```

### Contract API

All arguments are strings, and every call returns a JSON string. Error messages start with a code: `INVALID_ARGUMENT:`, `FORBIDDEN:`, `DOCUMENT_EXISTS:`, `HASH_EXISTS:`, `NOT_FOUND:` or `ALREADY_REVOKED:`.

| Transaction | Type | Result |
|---|---|---|
| `IssueDocument(recordJson)` | submit | stored record; event `DocumentsIssued {ids:[id]}` |
| `IssueDocuments(recordsJson)` | submit | array of records. Takes 1–100 records and is atomic: one bad record writes nothing. Event `DocumentsIssued {ids}` |
| `RevokeDocument(id, reason, revokedBy)` | submit | updated record; event `DocumentRevoked {id, reason}` |
| `QueryDocument(id)` / `QueryByHash(fileHash)` | evaluate | `{"found":false}` or `{"found":true,"record":{…}}` |
| `QueryBySubject(subjectRef)` | evaluate | array of records |
| `GetDocumentHistory(id)` | evaluate | `[{txId, timestamp, isDelete, record}]`, oldest first |
| `Ping()` | evaluate | `{mspId, clientId, txTimestamp, canIssue}` |

`recordJson` = `{id, fileHash, metadataHash, kind, source, subjectRef, batchId?, templateId?, supersedes?, issuedBy}`.
Validation:

- `id`: `^[A-Z0-9][A-Z0-9-]{5,63}$`
- hashes: 64 lowercase hex characters
- refs: `^[A-Za-z0-9_-]{1,64}$`
- `supersedes`: must point to a document that already exists
- `issuedBy`: 1–128 characters
- `reason`: 3–500 characters

---

## Quick start (fresh EC2 host)

Prerequisites: Ubuntu 22.04/24.04 (x86_64 or Graviton arm64), Docker Engine with the Compose v2 plugin, `jq`, `curl`, `openssl`, and your user in the `docker` group.

```bash
sudo apt-get update && sudo apt-get install -y jq curl openssl
# Docker: https://docs.docker.com/engine/install/ubuntu/  then:
sudo usermod -aG docker "$USER" && newgrp docker

cd blockchain/network
./network.sh all
```

`all` runs these steps in order: `prereq` → `up` → `channel` → `deploy` → `export-identity`. Every step is idempotent, so you can re-run any of them safely.

## Commands

| Command | What it does |
|---|---|
| `./network.sh prereq` | Checks docker, compose v2, jq, openssl and curl. Downloads the Fabric and Fabric CA release tarballs for linux/darwin and amd64/arm64 into `blockchain/fabric-bin/{bin,config}` (skipped when already present). Pulls the images. |
| `./network.sh up` | Creates the `safedocs_fabric` network and starts both CAs. On first run, it registers and enrolls every identity with random secrets. Then it starts the orderers and peers, waits for `/healthz`, and restarts the chaincode container if one was deployed. |
| `./network.sh channel` | Builds the genesis block with configtxgen, runs `osnadmin channel join` on all 3 orderers, then `peer channel join` on both peers. Nodes that already joined are skipped. |
| `./network.sh deploy [--force]` | Builds the chaincode image (unit tests run inside the build) and packages it as ccaas. Installs it on both peers, approves it, starts the chaincode container, commits, and checks it with `Ping` as the app identity. When nothing changed it does nothing. When something changed it upgrades automatically (see below). |
| `./network.sh export-identity [--uid UID[:GID]]` | Writes `network/app-identity/{cert.pem,key.pem,tls-ca.pem,fabric.env}` with mode 600. `--uid` chowns the files for the user the web app container runs as. |
| `./network.sh status` | Shows containers, health endpoints, channel heights per peer and orderer, the committed chaincode definition, a `Ping` result, whether the running chaincode image matches the deployed build, and certificate expiry dates. |
| `./network.sh down` | Stops and removes the containers. **Ledgers, crypto and secrets are kept**, and `up` brings everything back. |
| `./network.sh clean --yes` | **Destroys** containers, ledger volumes, crypto material, secrets and build state. It refuses to run without `--yes`. Backups and images are kept. |
| `./network.sh backup` | Briefly stops the nodes and archives `organizations/`, `.secrets/`, `channel-artifacts/`, `build/`, `app-identity/`, `.env` and all five ledger volumes into `blockchain/backups/safedocs-fabric-<UTC>.tar.gz` (mode 600). Then it restarts the nodes. |
| `./network.sh restore FILE --yes` | Replaces the current state with a backup, then runs `up`. |

Configuration lives in `network/.env`, which is created from `.env.example` on first run:

- `FABRIC_VERSION`, `CA_VERSION`
- `CHANNEL_NAME`, `CHAINCODE_NAME`, `CHAINCODE_VERSION`
- `ENDORSEMENT_POLICY`, `SAFEDOCS_ISSUER_MSPS`
- `CERT_EXPIRY` (default 5 years)
- `FABRIC_LOGGING_SPEC`, `COMPOSE_PROJECT_NAME`

The file is parsed as plain `KEY=VALUE` and never executed.

## Connecting the web app

After `export-identity`:

| Item | Value |
|---|---|
| Identity files | `blockchain/network/app-identity/cert.pem`, `key.pem` (PKCS#8 EC private key), `tls-ca.pem` |
| `fabric.env` | `FABRIC_MSP_ID=GraphicEraMSP`, `FABRIC_CHANNEL=safedocs`, `FABRIC_CHAINCODE=safedocs`, `FABRIC_PEERS=peer0.geu.safedocs.internal:7051,peer1.geu.safedocs.internal:8051` |
| Docker network | `safedocs_fabric`: declare it `external: true` in the app's compose file |
| TLS | Verify the peers with `tls-ca.pem`. The hostnames in `FABRIC_PEERS` match the certificate SANs, so no override is needed. An app running directly on the host can use `localhost:7051,localhost:8051` instead (SAN `localhost`). |

Mount `app-identity/` read-only into the app container. Make sure the container user can read files that are mode 600, either by running as the same UID or by using `export-identity --uid <uid>`.

## Upgrading the chaincode

1. Edit `chaincode/safedocs/src`, then run `npm test`.
2. Run `./network.sh deploy`.

`deploy` hashes the chaincode source together with the endorsement policy and compares the result with `build/chaincode.env`. When anything changed, it:

- reads the committed definition (`querycommitted`) and uses **sequence + 1**
- picks the version: an explicitly changed `CHAINCODE_VERSION` wins; otherwise the last number of the committed version is bumped (`1.0` → `1.1`)
- builds `safedocs-chaincode:<version>`, packages `safedocs_<version>`, installs, approves, swaps the chaincode container to the new package id, and commits

The container swap happens just before the commit, so transactions are unavailable for a few seconds. The web app queues and retries anchoring, so nothing is lost.

To change the endorsement policy, edit `ENDORSEMENT_POLICY` and run `deploy`. To redeploy identical code, use `deploy --force`.

## Adding a second organisation later

A second organisation could be, for example, Graphic Era Hill University or an external auditor. Adding one moves the trust model from one institution to several:

1. Add a CA service, peers and their volumes to `compose/`.
2. Add a `ca_settings`/`create_<org>_org` pair to `scripts/ca.sh`, modelled on `create_peer_org`.
3. Add the org to `configtx/configtx.yaml` under `Organizations`. For an **existing** channel, apply a channel config update: fetch the config with `peer channel fetch config`, add the org definition generated by `configtxgen -printOrg`, compute the update with `configtxlator compute_update`, sign it as the GraphicEra admin, and submit it with `peer channel update`.
4. Join the new peers with `peer channel fetch 0` followed by `peer channel join`.
5. Raise the endorsement policy, for example `AND('GraphicEraMSP.peer','AuditorMSP.peer')`. Both orgs must then approve the definition. Add the new MSP to `SAFEDOCS_ISSUER_MSPS` only if that org may issue documents.
6. Run `./network.sh deploy` to bump the sequence. The new org approves the same definition with its own admin.

## Backup and restore

- Run `./network.sh backup` from cron. A daily run at 02:00 looks like `0 2 * * * cd /opt/safedocs/blockchain/network && ./network.sh backup`. The nodes pause for a few seconds.
- The archive contains **private keys and CA secrets**. Encrypt it before it leaves the host, for example with `age` or `gpg`, or upload it to S3 with SSE-KMS. Keep at least one copy off-host.
- To restore on the same host or a new one: copy the repository and the archive, run `./network.sh prereq`, then run `./network.sh restore /path/to/safedocs-fabric-<UTC>.tar.gz --yes`.
- Ledger data can also be rebuilt from scratch: a peer that joins with the genesis block pulls every block from the orderers. The backups exist mainly to preserve **identities** (CA keys and the app key) and the Raft WAL.

## Certificate renewal

Certificates last `CERT_EXPIRY`, which defaults to 43800h (5 years). The CA root lasts 15 years. `./network.sh status` lists the expiry dates. To renew a node before its certificate expires:

```bash
cd blockchain/network
export PATH="$PWD/../fabric-bin/bin:$PATH"
export FABRIC_CA_CLIENT_HOME=$PWD/organizations/ca-admin/geu
# re-enroll peer0 TLS (repeat for msp/ and for other nodes; orderers use ca-admin/orderer, port 9054)
fabric-ca-client enroll -u "https://peer0:$(cat .secrets/geu/peer0.secret)@localhost:7054" --caname ca-geu \
  --tls.certfiles organizations/fabric-ca/geu/ca-cert.pem --enrollment.profile tls \
  --csr.hosts peer0.geu.safedocs.internal --csr.hosts localhost \
  -M "$PWD/organizations/peerOrganizations/geu.safedocs.internal/peers/peer0.geu.safedocs.internal/tls-new"
```

After enrolling, replace `server.crt` and `server.key` and restart the container. For the app identity, re-enroll `safedocs-app` and run `export-identity` again. For orderers, also update the consenter TLS certificates in the channel config.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `Cannot talk to the Docker daemon` | `sudo systemctl start docker`. Add your user to the `docker` group, then log in again. |
| `Missing .../fabric-bin/bin/peer` | Run `./network.sh prereq`. GitHub must be reachable for the download. |
| `ca-geu did not become ready` | `docker logs ca_geu`. Port 7054 might be taken: `ss -ltnp \| grep 7054`. |
| `fabric-ca-client ... failed` | Read the log at `network/build/logs/fabric-ca-client.log`. Re-running `up` is safe: secrets are re-synced and partial enrollments are redone. |
| Orderer does not join the channel | `docker logs orderer0.safedocs.internal`. Check the admin TLS files in `organizations/ordererOrganizations/.../tls`. |
| `peer channel join` fails | The peer may still be starting: wait for `curl 127.0.0.1:9446/healthz`. |
| Chaincode `Ping` fails after deploy | `docker logs safedocs-chaincode`. The `CHAINCODE_ID` in `build/chaincode.env` must match `peer lifecycle chaincode queryinstalled`. |
| Gateway error `FORBIDDEN: identity lacks attribute` | The app is using the wrong certificate. Re-run `export-identity` and make sure the app loads `app-identity/cert.pem`. |
| Gateway error `HASH_EXISTS` / `DOCUMENT_EXISTS` | That file or id is already anchored. Query it with `QueryByHash` or `QueryDocument` and reuse the existing record. |
| Raft warnings while one orderer is down | Expected: 2 of 3 orderers keep consensus. Restart the stopped one with `./network.sh up`. |
| Start over completely | `./network.sh backup`, then `./network.sh clean --yes`, then `./network.sh all`. **The new network gets new identities, so previously anchored documents are gone.** |

Logs: `docker logs -f peer0.geu.safedocs.internal` (and the same for the other containers). Prometheus metrics are at `http://127.0.0.1:<ops-port>/metrics`.

## Chaincode development

```bash
cd blockchain/chaincode/safedocs
npm ci
npm test        # compiles tests and runs node:test against an in-memory Fabric stub
npm run build   # emits dist/ used by fabric-chaincode-node
```

The mock stub in `test/mock-context.ts` reproduces the Fabric behaviour the contract depends on:

- reads see only committed state
- a transaction that fails writes nothing
- history comes back newest-first

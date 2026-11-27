# Deploying SafeDocs on AWS EC2

This guide puts the whole system on one EC2 instance: the Hyperledger Fabric network (3 Raft orderers, 2 peers,
2 certificate authorities, chaincode), PostgreSQL, the Next.js app and Caddy for HTTPS. Fabric ports are bound to
`127.0.0.1` and the private Docker network only; the internet sees ports 80 and 443.

## 1. AWS resources

| Resource | Recommendation |
| --- | --- |
| Instance | `t3.large` (2 vCPU, 8 GB) minimum; `m6i.large` / `m7g.large` for heavy convocation batches. Ubuntu Server 24.04 LTS, x86_64 or arm64. |
| Root volume | gp3, 60 GB, **encrypted** (KMS). Ledgers, Postgres and documents live here unless you use S3. |
| Elastic IP | Attach one so the DNS record never changes. |
| Security group | Inbound: 443/tcp and 443/udp from `0.0.0.0/0`, 80/tcp from `0.0.0.0/0` (certificate issuance and redirect), 22/tcp **from the IT office IP only** (or use SSM Session Manager and close 22). Outbound: all. |
| IAM instance role | Only if you use S3: `s3:PutObject`, `s3:GetObject`, `s3:DeleteObject` on the documents bucket, `s3:PutObject` on the backup bucket. No access keys on disk. |
| S3 (optional) | Documents bucket: Block Public Access on, SSE-S3 or SSE-KMS, versioning on. Backup bucket: versioning + Object Lock (compliance mode) + lifecycle to Glacier. |
| DNS | `A` record, e.g. `verify.geu.ac.in` → Elastic IP. |

> **Choose the domain carefully.** `APP_URL` is printed inside every QR code. Changing it later breaks every issued
> document's QR, so pick a long-lived university subdomain.

## 2. Prepare the instance

```bash
ssh ubuntu@<elastic-ip>
sudo mkdir -p /opt/safedocs && sudo chown ubuntu:ubuntu /opt/safedocs
git clone <your-repository-url> /opt/safedocs      # or rsync this folder
cd /opt/safedocs
sudo ./deploy/scripts/ec2-bootstrap.sh
exit                                                # log in again so the docker group applies
```

The bootstrap installs Docker Engine + Compose v2, jq, AWS CLI, enables automatic security updates, fail2ban, UFW
(22/80/443 only) and 4 GB swap.

## 3. Start the blockchain

```bash
cd /opt/safedocs/blockchain/network
./network.sh all
```

This downloads the Fabric 2.5.16 and Fabric CA 1.5.22 binaries, starts the CAs, enrolls every identity with random
secrets (stored in `.secrets/`, mode 600), starts the orderers and peers, creates the `safedocs` channel, builds and
deploys the chaincode as a service, and writes the application identity to `app-identity/`.

Give the web container (UID 1001) ownership of the identity files, then check health:

```bash
./network.sh export-identity --uid 1001:1001
./network.sh status
```

`status` must show both peers joined, the chaincode committed and `Ping` returning `"canIssue": true`.

## 4. Configure and start the application

```bash
cd /opt/safedocs/deploy
cp .env.example .env
./scripts/generate-secrets.sh        # fills POSTGRES_PASSWORD, SESSION_SECRET, STORAGE_ENCRYPTION_KEY, HASH_PEPPER, admin password
nano .env                            # set DOMAIN, APP_URL, BOOTSTRAP_ADMIN_EMAIL, institution details
docker compose up -d --build
docker compose logs -f web           # wait for "document worker started"
```

**Immediately copy `deploy/.env` into the university password manager or AWS Secrets Manager.**
`STORAGE_ENCRYPTION_KEY` decrypts every stored document and `HASH_PEPPER` links on-chain records to students; neither
can be recovered if lost.

Open `https://<DOMAIN>/login`, sign in with `BOOTSTRAP_ADMIN_EMAIL` and the generated password, set a new password,
and enrol two-factor sign-in (required for administrators and issuers by default). Then delete the
`BOOTSTRAP_ADMIN_PASSWORD` line from `.env` and run `docker compose up -d` again.

Verify the deployment:

```bash
curl -s https://<DOMAIN>/api/health          # {"status":"ok","database":"ok","ledger":"ok",...}
```

In the portal, **Blockchain network** should show both peers reachable, the block height, and "Ready to issue".

## 5. First steps for the examination office

1. **Users**: create accounts for issuers (exam cell staff) and viewers. Each gets a one-time temporary password.
2. **Templates**: start from a preset, upload the university logo, signatures and seal as transparent PNGs (or the
   full certificate artwork as a background), adjust positions, preview the PDF, save.
3. **Generate documents**: download the template's sample CSV, fill it from the result system, upload, check the
   validation report, and issue. Download the ZIP or print PDF from the batch page.
4. **Upload scans**: register legacy paper documents, then download the QR sticker sheet.

## 6. Backups

```bash
crontab -e
15 2 * * * BACKUP_S3_URI=s3://<backup-bucket> RETENTION_DAYS=14 /opt/safedocs/deploy/scripts/backup.sh >> /home/ubuntu/safedocs-backup.log 2>&1
```

Each run stores a Postgres dump, the encrypted document files, the Fabric snapshot (crypto material, secrets,
ledgers; the nodes pause for a few seconds and the app retries automatically), and `deploy/.env`. Archives contain
private keys: keep the bucket private, encrypted and Object-Locked. Also enable **EBS snapshots** through AWS Data
Lifecycle Manager.

**Test a restore every term** on a separate instance:
`./network.sh restore <safedocs-fabric-*.tar.gz> --yes`, `pg_restore -d safedocs postgres.dump`, extract
`files.tar.gz` into the `safedocs_files` volume, copy `deploy.env` to `deploy/.env`, `docker compose up -d`.

## 7. Operations

| Task | How |
| --- | --- |
| Update the app | `git pull && cd deploy && docker compose up -d --build web` (migrations run on start) |
| Set or reset a password | `ssh -t … "/opt/safedocs/deploy/scripts/set-password.sh <email>"` (hidden prompt, no forced change, unlocks the account; `--create` adds an administrator) |
| Check a deployment | `BASE=https://<DOMAIN> ./deploy/scripts/smoke-test.sh` — 32 end-to-end checks on the real ledger; test documents are revoked afterwards |
| Disk housekeeping | Weekly cron: `docker builder prune -f --filter until=168h; docker image prune -f` |
| Small instances | `sudo SWAP_GB=2 INSTALL_AWSCLI=0 ./deploy/scripts/ec2-bootstrap.sh`; use at least 20 GB of disk (the web image build needs about 4 GB) |
| Upgrade chaincode | edit `blockchain/chaincode/safedocs`, run `./network.sh deploy` (sequence and version bump automatically) |
| Logs | `docker compose logs -f web` (JSON lines; ship to CloudWatch with the CloudWatch agent) |
| Health monitoring | Point Route 53 health checks or UptimeRobot at `https://<DOMAIN>/api/health` |
| Fabric metrics | Prometheus endpoints on `127.0.0.1:9443–9447` (orderers, peers) |
| Certificate renewal | Fabric certificates last 5 years (`CERT_EXPIRY`); the Network page warns 60 days before the app identity expires |
| Stop everything | `cd deploy && docker compose down` then `cd blockchain/network && ./network.sh down` (data is kept) |

## 8. Growing the network

The network starts with one organisation, which keeps operations simple. To make records independently witnessed,
add a second organisation (for example the University Grants Commission, an affiliated university, or a separate
audit office) with its own peer on its own host, and change the endorsement policy to require both. See
`blockchain/README.md`, "Adding a second organisation". Peers on different hosts also give real crash tolerance:
move `orderer2` and `peer1` to a second EC2 instance in another Availability Zone.

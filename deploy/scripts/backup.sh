#!/usr/bin/env bash
# Nightly SafeDocs backup: Postgres dump, encrypted document files, Fabric crypto +
# ledgers, and the deploy configuration. Optionally uploads to S3.
#
#   ./deploy/scripts/backup.sh
#   BACKUP_S3_URI=s3://geu-safedocs-backups RETENTION_DAYS=30 ./deploy/scripts/backup.sh
#
# Cron (as the deploy user):  15 2 * * * /opt/safedocs/deploy/scripts/backup.sh >> /var/log/safedocs-backup.log 2>&1
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BACKUP_ROOT="${BACKUP_DIR:-${ROOT}/backups}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="${BACKUP_ROOT}/${STAMP}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
COMPOSE=(docker compose -f "${ROOT}/deploy/docker-compose.yml" --env-file "${ROOT}/deploy/.env")

umask 077
mkdir -p "${OUT}"
echo "[$(date -u +%FT%TZ)] backup → ${OUT}"

echo "  postgres"
"${COMPOSE[@]}" exec -T postgres pg_dump -U safedocs -d safedocs --format=custom --no-owner > "${OUT}/postgres.dump"

echo "  document files (already AES-256-GCM encrypted)"
docker run --rm -v safedocs_files:/data:ro -v "${OUT}:/backup" alpine:3 \
  sh -c "tar -czf /backup/files.tar.gz -C /data . && chown $(id -u):$(id -g) /backup/files.tar.gz && chmod 600 /backup/files.tar.gz"

echo "  blockchain (crypto material, secrets, ledgers — nodes pause briefly)"
(cd "${ROOT}/blockchain/network" && ./network.sh backup)
latest="$(ls -1t "${ROOT}/blockchain/backups"/safedocs-fabric-*.tar.gz | head -n1)"
mv "${latest}" "${OUT}/"

echo "  configuration"
cp "${ROOT}/deploy/.env" "${OUT}/deploy.env"

( cd "${OUT}" && sha256sum ./* > SHA256SUMS )

if [[ -n "${BACKUP_S3_URI:-}" ]]; then
  echo "  uploading to ${BACKUP_S3_URI}/${STAMP}/"
  aws s3 cp --recursive --only-show-errors --sse AES256 "${OUT}" "${BACKUP_S3_URI%/}/${STAMP}/"
fi

find "${BACKUP_ROOT}" -mindepth 1 -maxdepth 1 -type d -mtime "+${RETENTION_DAYS}" -exec rm -rf {} +
echo "[$(date -u +%FT%TZ)] backup complete"

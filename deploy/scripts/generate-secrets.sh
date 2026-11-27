#!/usr/bin/env bash
# Fill empty secret values in deploy/.env with strong random values (idempotent:
# existing values are never overwritten). Prints the bootstrap admin password once.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ -f .env ]] || cp .env.example .env
chmod 600 .env

set_if_empty() {
  local key="$1" value="$2"
  if grep -qE "^${key}=$" .env; then
    # Use a delimiter that cannot appear in base64/hex values.
    sed -i.bak "s|^${key}=$|${key}=${value}|" .env && rm -f .env.bak
    echo "generated ${key}"
  fi
}

set_if_empty POSTGRES_PASSWORD "$(openssl rand -hex 24)"
set_if_empty SESSION_SECRET "$(openssl rand -base64 48 | tr -d '\n')"
set_if_empty STORAGE_ENCRYPTION_KEY "$(openssl rand -base64 32 | tr -d '\n')"
set_if_empty HASH_PEPPER "$(openssl rand -base64 48 | tr -d '\n')"
if grep -qE "^BOOTSTRAP_ADMIN_PASSWORD=$" .env; then
  pw="$(openssl rand -base64 18 | tr -d '/+=\n')9a"
  set_if_empty BOOTSTRAP_ADMIN_PASSWORD "${pw}"
  echo
  echo "First administrator password (change it at first sign-in): ${pw}"
fi
echo
echo "Back up deploy/.env now (password manager or AWS Secrets Manager)."
echo "Without STORAGE_ENCRYPTION_KEY the stored documents cannot be decrypted."

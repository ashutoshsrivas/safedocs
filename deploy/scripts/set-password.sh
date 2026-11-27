#!/usr/bin/env bash
# Set (or reset) a SafeDocs user's password from the server, with no forced change at
# next sign-in. Also unlocks the account and signs it out everywhere. Use it as the
# break-glass path when an administrator is locked out.
#
#   ./deploy/scripts/set-password.sh <email>                 existing user
#   ./deploy/scripts/set-password.sh <email> --create [name]  new administrator
#
# From your own computer (the prompt hides what you type):
#   ssh -t -i safedocs.pem ubuntu@<server> "/opt/safedocs/deploy/scripts/set-password.sh <email>"
set -euo pipefail

EMAIL="$(printf '%s' "${1:-}" | tr '[:upper:]' '[:lower:]' | xargs)"
[[ "${EMAIL}" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] || { echo "Usage: $0 <email> [--create [name]]" >&2; exit 1; }
CREATE=0
NAME=""
if [[ "${2:-}" == "--create" ]]; then CREATE=1; NAME="${3:-Administrator}"; fi

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
COMPOSE=(docker compose -f "${ROOT}/deploy/docker-compose.yml" --env-file "${ROOT}/deploy/.env")
PSQL=("${COMPOSE[@]}" exec -T postgres psql -q -X -U safedocs -d safedocs -v ON_ERROR_STOP=1)

exists="$("${PSQL[@]}" -At -v email="${EMAIL}" <<'SQL'
select count(*) from users where email = :'email';
SQL
)"
if [[ "${exists}" == "0" && "${CREATE}" == "0" ]]; then
  echo "No user ${EMAIL}. Add --create to make a new administrator." >&2
  exit 1
fi

[[ -t 0 ]] || { echo "Run this interactively (use ssh -t) so the password stays hidden." >&2; exit 1; }
read -rsp "New password for ${EMAIL}: " PW; echo
read -rsp "Repeat the password: " PW2; echo
[[ "${PW}" == "${PW2}" ]] || { echo "The passwords do not match." >&2; exit 1; }
(( ${#PW} >= 12 )) || { echo "Use at least 12 characters." >&2; exit 1; }
[[ "${PW}" =~ [A-Za-z] && "${PW}" =~ [0-9] ]] || { echo "Mix letters and numbers." >&2; exit 1; }

# Same format the app uses: scrypt$N$r$p$salt$hash (N=2^15, r=8, p=1, 64-byte key, NFKC).
HASH="$(PW="${PW}" python3 -c '
import base64, hashlib, os, unicodedata
pw = unicodedata.normalize("NFKC", os.environ["PW"]).encode()
salt = os.urandom(16)
h = hashlib.scrypt(pw, salt=salt, n=32768, r=8, p=1, maxmem=128*32768*8*2, dklen=64)
print("scrypt$32768$8$1$%s$%s" % (base64.b64encode(salt).decode(), base64.b64encode(h).decode()))
')"
unset PW PW2

"${PSQL[@]}" -v email="${EMAIL}" -v hash="${HASH}" -v name="${NAME}" -v create="${CREATE}" <<'SQL'
insert into users (email, name, password_hash, role, must_change_password)
  select :'email', :'name', :'hash', 'SUPER_ADMIN', false
  where :'create' = '1' and not exists (select 1 from users where email = :'email');
update users set password_hash = :'hash', must_change_password = false, is_active = true,
  failed_login_count = 0, locked_until = null, password_changed_at = now()
  where email = :'email';
delete from sessions where user_id = (select id from users where email = :'email');
insert into audit_logs (actor_email, action, target_type, target_id, details)
  select 'server-console', 'user.password_reset', 'user', id::text, '{"via":"deploy/scripts/set-password.sh"}'::jsonb
  from users where email = :'email';
SQL
echo "Password set for ${EMAIL}. No change is required at next sign-in; other sessions were signed out."

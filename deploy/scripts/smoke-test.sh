#!/usr/bin/env bash
# Post-deployment smoke test. Run ON the server after every deploy or update:
#   BASE=https://verify.example.edu ./deploy/scripts/smoke-test.sh
# It creates a temporary administrator (credentials generated here, never printed),
# issues 3 test marksheets + 1 scan on the REAL ledger, checks downloads, public
# verification and security controls, then REVOKES every test document (enrollment
# numbers TEST000x) and disables the test account. Ledger entries are permanent, so
# the test documents stay on-chain, marked revoked.
set -euo pipefail
BASE="${BASE:?}"
WORK="$(mktemp -d)"; chmod 700 "${WORK}"
JAR="${WORK}/jar"
COMPOSE=(docker compose -f /opt/safedocs/deploy/docker-compose.yml --env-file /opt/safedocs/deploy/.env)
EMAIL="e2e-test@safedocs.local"
PW="E2e-$(openssl rand -hex 12)-x9"
TOTP_SECRET=""
pass() { printf '  \033[32mPASS\033[0m %s\n' "$*"; }
fail() { printf '  \033[31mFAIL\033[0m %s\n' "$*"; exit 1; }
api() { # method path [json]
  local m="$1" p="$2" body="${3:-}"
  if [[ -n "${body}" ]]; then
    curl -sS -b "${JAR}" -c "${JAR}" -X "${m}" -H "Origin: ${BASE}" -H 'Content-Type: application/json' -d "${body}" "${BASE}${p}"
  else
    curl -sS -b "${JAR}" -c "${JAR}" -X "${m}" -H "Origin: ${BASE}" "${BASE}${p}"
  fi
}
totp() { python3 - "$1" <<'PY'
import base64,hmac,hashlib,struct,sys,time
s=sys.argv[1]; k=base64.b32decode(s+"="*(-len(s)%8))
c=struct.pack(">Q",int(time.time())//30); d=hmac.new(k,c,hashlib.sha1).digest()
o=d[-1]&15; print("%06d"%((struct.unpack(">I",d[o:o+4])[0]&0x7fffffff)%1000000))
PY
}

echo "== 1. Public endpoints over HTTPS"
health="$(curl -sS "${BASE}/api/health")"
[[ "$(jq -r .status <<<"${health}")" == "ok" ]] && pass "health: ${health}" || fail "health: ${health}"
hdr="$(curl -sSI "${BASE}/")"
grep -qi '^strict-transport-security' <<<"${hdr}" && pass "HSTS present" || fail "no HSTS"
grep -qi "^content-security-policy: .*nonce-" <<<"${hdr}" && pass "nonce CSP present" || fail "no CSP"
[[ "$(curl -s -o /dev/null -w '%{http_code}' "http://${BASE#https://}/")" =~ ^30[18]$ ]] && pass "HTTP redirects to HTTPS" || fail "no HTTP→HTTPS redirect"

echo "== 2. Temporary test administrator"
HASH="$(python3 - "${PW}" <<'PY'
import base64,hashlib,os,sys
salt=os.urandom(16); h=hashlib.scrypt(sys.argv[1].encode(),salt=salt,n=32768,r=8,p=1,maxmem=128*32768*8*2,dklen=64)
print("scrypt$32768$8$1$%s$%s"%(base64.b64encode(salt).decode(),base64.b64encode(h).decode()))
PY
)"
"${COMPOSE[@]}" exec -T postgres psql -q -U safedocs -d safedocs -v ON_ERROR_STOP=1 \
  -c "insert into users (email,name,password_hash,role,must_change_password) values ('${EMAIL}','Deployment test','${HASH}','SUPER_ADMIN',false) on conflict (email) do update set password_hash=excluded.password_hash, is_active=true, totp_enabled=false, totp_secret_enc=null, totp_last_step=null, failed_login_count=0, locked_until=null;" >/dev/null
pass "test user ready"

r="$(api POST /api/auth/login "{\"email\":\"${EMAIL}\",\"password\":\"${PW}\"}")"
[[ "$(jq -r .status <<<"${r}")" == "ok" ]] && pass "password sign-in" || fail "login: ${r}"
r="$(api GET /api/documents)"; [[ "$(jq -r .error.code <<<"${r}")" == "FORBIDDEN" ]] && pass "blocked until 2FA is enrolled (MFA policy enforced)" || fail "MFA not enforced: ${r}"
r="$(api POST /api/account/mfa '{"action":"begin"}')"; TOTP_SECRET="$(jq -r .secret <<<"${r}")"
[[ -n "${TOTP_SECRET}" && "${TOTP_SECRET}" != null ]] || fail "mfa begin: ${r}"
r="$(api POST /api/account/mfa "{\"action\":\"confirm\",\"code\":\"$(totp "${TOTP_SECRET}")\"}")"
[[ "$(jq -r .ok <<<"${r}")" == "true" ]] && pass "2FA enrolled" || fail "mfa confirm: ${r}"
rm -f "${JAR}"; sleep 31
r="$(api POST /api/auth/login "{\"email\":\"${EMAIL}\",\"password\":\"${PW}\"}")"
CH="$(jq -r .challenge <<<"${r}")"; [[ "$(jq -r .status <<<"${r}")" == "mfa" ]] || fail "expected MFA challenge: ${r}"
r="$(api POST /api/auth/mfa "{\"challenge\":\"${CH}\",\"code\":\"$(totp "${TOTP_SECRET}")\"}")"
[[ "$(jq -r .status <<<"${r}")" == "ok" ]] && pass "sign-in with password + TOTP" || fail "mfa login: ${r}"

echo "== 3. Blockchain status through the app's Fabric Gateway client"
r="$(api GET /api/network)"
jq -e '.status.ping.canIssue == true and .status.blockHeight > 0' <<<"${r}" >/dev/null && pass "gateway ping ok, canIssue, block height $(jq .status.blockHeight <<<"${r}")" || fail "network: ${r}"
jq -e '[.status.peers[] | select(.reachable)] | length == 2' <<<"${r}" >/dev/null && pass "both peers reachable" || fail "peers: $(jq -c .status.peers <<<"${r}")"

echo "== 4. Template + CSV issuance on Fabric"
TID="$(api POST /api/templates '{"name":"Deployment test marksheet","kind":"MARKSHEET","presetId":"semester-marksheet"}' | jq -r .template.id)"
[[ "${TID}" =~ ^[0-9a-f-]{36}$ ]] && pass "template ${TID}" || fail "template"
cat > "${WORK}/t.csv" <<CSV
enrollmentNo,studentName,program,semester,examSession,sgpa,cgpa,result,subject.code,subject.name,subject.credits,subject.maxMarks,subject.marksObtained,subject.grade
TEST0001,Deployment Test One,B.Tech,V,Dec 2025,8.10,8.00,Pass,CS301,Algorithms,4,100,81,A
TEST0001,,,,,,,,CS302,Operating Systems,4,100,77,B+
TEST0002,Deployment Test Two,B.Tech,V,Dec 2025,7.50,7.40,Pass,CS301,Algorithms,4,100,70,B
TEST0003,Deployment Test Three,B.Tech,V,Dec 2025,9.00,8.90,Pass,CS301,Algorithms,4,100,92,O
CSV
r="$(curl -sS -b "${JAR}" -H "Origin: ${BASE}" -F templateId="${TID}" -F name="Deployment test batch" -F issueDate="$(date -u +%F)" -F csv=@"${WORK}/t.csv" "${BASE}/api/batches/generate")"
BID="$(jq -r .batchId <<<"${r}")"; [[ "${BID}" =~ ^[0-9a-f-]{36}$ ]] && pass "batch ${BID} queued ($(jq .total <<<"${r}") docs)" || fail "generate: ${r}"
for i in $(seq 1 60); do
  st="$(api GET "/api/batches/${BID}" | jq -r .batch.state)"; [[ "${st}" != PROCESSING ]] && break; sleep 2
done
c="$(api GET "/api/batches/${BID}" | jq -c .batch.counts)"
[[ "$(jq .ANCHORED <<<"${c}")" == 3 ]] && pass "all 3 anchored on Fabric in ~$((i*2))s ${c}" || fail "batch not anchored: ${c}"
docs="$(api GET "/api/documents?batchId=${BID}")"
DOC="$(jq -r '.rows[0].id' <<<"${docs}")"; TX="$(jq -r '.rows[0].txId' <<<"${docs}")"; BLK="$(jq -r '.rows[0].blockNumber' <<<"${docs}")"
pass "document ${DOC} tx ${TX:0:16}… block ${BLK}"

echo "== 5. Downloads"
curl -sS -b "${JAR}" -o "${WORK}/b.zip" "${BASE}/api/batches/${BID}/download?format=zip"
n="$(unzip -l "${WORK}/b.zip" | grep -c '\.pdf$')"; [[ "${n}" == 3 ]] && pass "ZIP has 3 PDFs + manifest" || fail "zip pdfs=${n}"
unzip -q -o "${WORK}/b.zip" -d "${WORK}/z"
f="$(ls "${WORK}"/z/documents/*"${DOC}".pdf)"; h="$(sha256sum "${f}" | cut -c1-64)"
grep -q "${DOC}.*${h}" "${WORK}/z/manifest.csv" && pass "PDF hash matches manifest" || fail "hash mismatch"
for fmt in merged manifest qr labels; do
  code="$(curl -sS -b "${JAR}" -o /dev/null -w '%{http_code}' "${BASE}/api/batches/${BID}/download?format=${fmt}")"
  [[ "${code}" == 200 ]] && pass "download ${fmt}" || fail "download ${fmt}: ${code}"
done

echo "== 6. Public verification (no session)"
v="$(curl -sS "${BASE}/api/verify/${DOC}")"
[[ "$(jq -r .state <<<"${v}")" == VALID ]] && pass "verify ${DOC}: VALID $(jq -c '[.checks[]|.status]' <<<"${v}")" || fail "verify: ${v}"
v="$(curl -sS -H "Origin: ${BASE}" -H 'Content-Type: application/json' -d "{\"fileHash\":\"${h}\"}" "${BASE}/api/verify/hash")"
[[ "$(jq -r .matched <<<"${v}")" == true ]] && pass "lookup by file fingerprint" || fail "hash lookup: ${v}"
[[ "$(curl -s -o /dev/null -w '%{http_code}' "${BASE}/v/${DOC}")" == 308 ]] && pass "QR short link redirects" || fail "short link"
[[ "$(curl -s -o "${WORK}/pub.pdf" -w '%{http_code}' "${BASE}/api/verify/${DOC}/file")" == 200 ]] && cmp -s "${WORK}/pub.pdf" "${f}" && pass "public archived PDF identical" || fail "public file"

echo "== 7. Scanned upload"
UB="$(api POST /api/batches/upload "{\"name\":\"Deployment test scans\",\"kind\":\"DEGREE\",\"issueDate\":\"$(date -u +%F)\"}" | jq -r .batch.id)"
cp "${f}" "${WORK}/scan.pdf"; printf '%% scan %s\n' "$(date +%s%N)" >> "${WORK}/scan.pdf"
r="$(curl -sS -b "${JAR}" -H "Origin: ${BASE}" -F "file=@${WORK}/scan.pdf;type=application/pdf" -F 'meta={"fields":{"studentName":"Deployment Test Scan","enrollmentNo":"TEST0009"}}' "${BASE}/api/batches/${UB}/files")"
SDOC="$(jq -r .document.id <<<"${r}")"; [[ "${SDOC}" =~ ^GEU- ]] && pass "scan registered ${SDOC}" || fail "upload: ${r}"
r="$(curl -sS -b "${JAR}" -H "Origin: ${BASE}" -F "file=@${f};type=application/pdf" -F 'meta={"fields":{"studentName":"X","enrollmentNo":"TEST0010"}}' "${BASE}/api/batches/${UB}/files")"
[[ "$(jq -r .error.code <<<"${r}")" == CONFLICT ]] && pass "duplicate file refused" || fail "duplicate: ${r}"
for i in $(seq 1 30); do [[ "$(api GET "/api/batches/${UB}" | jq -r .batch.state)" == COMPLETED ]] && break; sleep 2; done
[[ "$(curl -s "${BASE}/api/verify/${SDOC}" | jq -r .state)" == VALID ]] && pass "scan verifies VALID" || fail "scan verify"

echo "== 8. Security checks"
[[ "$(curl -s -o /dev/null -w '%{http_code}' "${BASE}/api/documents")" == 401 ]] && pass "API requires sign-in" || fail "unauthenticated access"
[[ "$(curl -s -b "${JAR}" -H 'Origin: https://evil.example' -H 'Content-Type: application/json' -d '{}' -o /dev/null -w '%{http_code}' "${BASE}/api/batches/upload")" == 403 ]] && pass "cross-site POST blocked" || fail "CSRF"

echo "== 9. Revoke all test documents (so they read as revoked forever)"
for d in $(api GET "/api/documents?q=TEST000&pageSize=50" | jq -r '.rows[] | select(.status=="ACTIVE" and .pipelineStatus=="ANCHORED") | .id'); do
  r="$(api POST "/api/documents/${d}" '{"action":"revoke","reason":"Deployment test document, not a real record"}')"
  [[ "$(jq -r .document.status <<<"${r}")" == REVOKED ]] || fail "revoke ${d}: ${r}"
done
[[ "$(curl -s "${BASE}/api/verify/${DOC}" | jq -r .state)" == REVOKED ]] && pass "revocation is on-chain and visible publicly" || fail "revoked state"
hist="$(curl -s "${BASE}/api/verify/${DOC}" | jq '.history | length')"; [[ "${hist}" == 2 ]] && pass "ledger history shows issue + revoke" || fail "history=${hist}"

echo "== 10. Clean up test account"
api POST /api/auth/logout >/dev/null
"${COMPOSE[@]}" exec -T postgres psql -q -U safedocs -d safedocs -c "update users set is_active=false, totp_secret_enc=null, totp_enabled=false where email='${EMAIL}'; delete from sessions where user_id=(select id from users where email='${EMAIL}');" >/dev/null
"${COMPOSE[@]}" exec -T postgres psql -q -U safedocs -d safedocs -c "update templates set is_archived=true where name='Deployment test marksheet';" >/dev/null
pass "test account disabled, test template archived"
rm -rf "${WORK}"
echo "ALL CHECKS PASSED"

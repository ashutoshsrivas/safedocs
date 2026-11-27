#!/usr/bin/env bash
# Chaincode-as-a-Service build, packaging and lifecycle (install/approve/commit)
# with automatic upgrade detection. Mirrors fabric-samples deployCCAAS.sh. Sourced.

CC_BUILD_DIR="${BUILD_DIR}/chaincode"
CC_IMAGE_REPO="safedocs-chaincode"
CC_ADDRESS="safedocs-chaincode:9999"

# --------------------------------------------------------------- state file
# build/chaincode.env remembers what is deployed so `up` can restart the
# chaincode container and `deploy` can detect when an upgrade is needed.
read_chaincode_state() {
  STATE_CHAINCODE_ID=""; STATE_CHAINCODE_IMAGE=""; STATE_SOURCE_HASH=""
  STATE_SEQUENCE="0"; STATE_VERSION=""; STATE_REQUESTED_VERSION=""; STATE_IMAGE_ID=""
  [[ -f "${CHAINCODE_STATE_FILE}" ]] || return 0
  local line key value
  while IFS= read -r line || [[ -n "${line}" ]]; do
    [[ "${line}" == *=* ]] || continue
    key="${line%%=*}"; value="${line#*=}"
    case "${key}" in
      CHAINCODE_ID) STATE_CHAINCODE_ID="${value}" ;;
      CHAINCODE_IMAGE) STATE_CHAINCODE_IMAGE="${value}" ;;
      CHAINCODE_SOURCE_HASH) STATE_SOURCE_HASH="${value}" ;;
      CHAINCODE_SEQUENCE) STATE_SEQUENCE="${value}" ;;
      CHAINCODE_DEPLOYED_VERSION) STATE_VERSION="${value}" ;;
      CHAINCODE_REQUESTED_VERSION) STATE_REQUESTED_VERSION="${value}" ;;
      CHAINCODE_IMAGE_ID) STATE_IMAGE_ID="${value}" ;;
    esac
  done < "${CHAINCODE_STATE_FILE}"
}

write_chaincode_state() {
  mkdir -p "${BUILD_DIR}"
  cat > "${CHAINCODE_STATE_FILE}" <<EOF
# Written by network.sh deploy on $(date -u +%Y-%m-%dT%H:%M:%SZ). Do not edit.
CHAINCODE_ID=$1
CHAINCODE_IMAGE=$2
CHAINCODE_IMAGE_ID=$3
CHAINCODE_SOURCE_HASH=$4
CHAINCODE_SEQUENCE=$5
CHAINCODE_DEPLOYED_VERSION=$6
CHAINCODE_REQUESTED_VERSION=${CHAINCODE_VERSION}
EOF
}

# Starts (or recreates) the chaincode container with the given package id/image.
start_chaincode_container() {
  local package_id="$1" image="$2"
  CHAINCODE_ID="${package_id}" CHAINCODE_IMAGE="${image}" compose up -d safedocs-chaincode
}

# Called by `up`: bring the chaincode service back after a restart.
restore_chaincode_container() {
  read_chaincode_state
  if [[ -n "${STATE_CHAINCODE_ID}" && -n "${STATE_CHAINCODE_IMAGE}" ]]; then
    if ! docker image inspect "${STATE_CHAINCODE_IMAGE}" >/dev/null 2>&1; then
      warn "Chaincode image ${STATE_CHAINCODE_IMAGE} is missing; run './network.sh deploy' to rebuild it"
      return 0
    fi
    log "Starting chaincode container (${STATE_CHAINCODE_ID})"
    start_chaincode_container "${STATE_CHAINCODE_ID}" "${STATE_CHAINCODE_IMAGE}"
  fi
}

# ------------------------------------------------------------------ helpers
chaincode_source_hash() {
  (
    cd "${CHAINCODE_SRC_DIR}" || exit 1
    find src package.json package-lock.json tsconfig.json Dockerfile -type f -print | LC_ALL=C sort | while IFS= read -r file; do
      printf '%s\n' "${file}"
      cat "${file}"
    done
    printf 'policy=%s\n' "${ENDORSEMENT_POLICY}"
  ) | sha256_of
}

query_committed_json() {
  use_peer 0
  peer lifecycle chaincode querycommitted --channelID "${CHANNEL_NAME}" --name "${CHAINCODE_NAME}" --output json 2>/dev/null || true
}

# Next version string: an explicitly changed CHAINCODE_VERSION wins, otherwise
# the last numeric component of the committed version is incremented.
next_chaincode_version() {
  local committed_version="$1"
  if [[ -z "${committed_version}" ]]; then
    printf '%s' "${CHAINCODE_VERSION}"
    return
  fi
  if [[ "${CHAINCODE_VERSION}" != "${committed_version}" && "${CHAINCODE_VERSION}" != "${STATE_REQUESTED_VERSION}" ]]; then
    printf '%s' "${CHAINCODE_VERSION}"
    return
  fi
  if [[ "${committed_version}" =~ ^(.*[^0-9])?([0-9]+)$ ]]; then
    printf '%s%s' "${BASH_REMATCH[1]}" "$((BASH_REMATCH[2] + 1))"
  else
    printf '%s.1' "${committed_version}"
  fi
}

policy_args() {
  POLICY_ARGS=()
  if [[ -n "${ENDORSEMENT_POLICY}" ]]; then
    POLICY_ARGS=(--signature-policy "${ENDORSEMENT_POLICY}")
  fi
}

package_chaincode() {
  local label="$1" pkg="$2"
  if [[ -s "${pkg}" ]]; then
    return 0
  fi
  local work="${CC_BUILD_DIR}/${label}"
  rm -rf "${work}"
  mkdir -p "${work}/src"
  cat > "${work}/src/connection.json" <<EOF
{"address":"${CC_ADDRESS}","dial_timeout":"10s","tls_required":false}
EOF
  cat > "${work}/metadata.json" <<EOF
{"type":"ccaas","label":"${label}"}
EOF
  COPYFILE_DISABLE=1 tar -C "${work}/src" -czf "${work}/code.tar.gz" connection.json
  COPYFILE_DISABLE=1 tar -C "${work}" -czf "${pkg}" metadata.json code.tar.gz
  rm -rf "${work}"
}

install_on_peers() {
  local pkg="$1" package_id="$2" i
  for i in "${!PEERS[@]}"; do
    use_peer "${i}"
    if peer lifecycle chaincode queryinstalled --output json 2>/dev/null \
        | jq -e --arg id "${package_id}" '.installed_chaincodes // [] | any(.package_id == $id)' >/dev/null; then
      log "Package already installed on $(peer_name "${i}")"
      continue
    fi
    retry 5 3 peer lifecycle chaincode install "${pkg}" \
      || fatal "Chaincode install failed on $(peer_name "${i}")"
    success "Installed ${package_id} on $(peer_name "${i}")"
  done
}

org_has_approved() {
  local version="$1" sequence="$2" output
  use_peer 0
  output="$(peer lifecycle chaincode checkcommitreadiness --channelID "${CHANNEL_NAME}" --name "${CHAINCODE_NAME}" \
    --version "${version}" --sequence "${sequence}" ${POLICY_ARGS[@]+"${POLICY_ARGS[@]}"} --output json 2>/dev/null || true)"
  jq -e --arg msp "${PEER_MSP}" '.approvals[$msp] == true' >/dev/null 2>&1 <<<"${output}"
}

ping_chaincode() {
  use_peer 0 app
  peer chaincode query -C "${CHANNEL_NAME}" -n "${CHAINCODE_NAME}" -c '{"function":"Ping","Args":[]}' 2>/dev/null
}

# -------------------------------------------------------------------- deploy
deploy_chaincode() {
  local force="${1:-}"
  step "Deploying chaincode '${CHAINCODE_NAME}' to channel '${CHANNEL_NAME}'"
  require_cmd docker peer jq tar
  [[ "${CHAINCODE_VERSION}" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$ ]] \
    || fatal "CHAINCODE_VERSION '${CHAINCODE_VERSION}' may only contain letters, digits, '.', '_' and '-'"
  peer_has_channel 0 || fatal "peer0 has not joined ${CHANNEL_NAME}; run './network.sh channel' first"
  mkdir -p "${CC_BUILD_DIR}"
  policy_args
  read_chaincode_state

  local committed committed_seq committed_version source_hash
  committed="$(query_committed_json)"
  committed_seq="$(jq -r '.sequence // 0' 2>/dev/null <<<"${committed}" || true)"
  committed_version="$(jq -r '.version // empty' 2>/dev/null <<<"${committed}" || true)"
  [[ "${committed_seq}" =~ ^[0-9]+$ ]] || committed_seq=0
  source_hash="$(chaincode_source_hash)"

  if (( committed_seq > 0 )) && [[ "${force}" != "--force" \
      && "${STATE_SEQUENCE}" == "${committed_seq}" && "${STATE_SOURCE_HASH}" == "${source_hash}" \
      && "${STATE_REQUESTED_VERSION}" == "${CHAINCODE_VERSION}" ]]; then
    log "Chaincode ${CHAINCODE_NAME} ${committed_version} (sequence ${committed_seq}) is up to date"
    if ! docker image inspect "${STATE_CHAINCODE_IMAGE}" >/dev/null 2>&1; then
      warn "Image ${STATE_CHAINCODE_IMAGE} missing - rebuilding it from the unchanged source"
      docker build --pull -t "${STATE_CHAINCODE_IMAGE}" -t "${CC_IMAGE_REPO}:latest" "${CHAINCODE_SRC_DIR}" \
        || fatal "docker build of the chaincode failed"
      write_chaincode_state "${STATE_CHAINCODE_ID}" "${STATE_CHAINCODE_IMAGE}" \
        "$(docker image inspect -f '{{.Id}}' "${STATE_CHAINCODE_IMAGE}")" "${STATE_SOURCE_HASH}" "${STATE_SEQUENCE}" "${STATE_VERSION}"
    fi
    start_chaincode_container "${STATE_CHAINCODE_ID}" "${STATE_CHAINCODE_IMAGE}"
    retry 10 3 ping_chaincode >/dev/null || warn "Chaincode did not answer Ping yet"
    success "Nothing to upgrade (use 'deploy --force' to redeploy anyway)"
    return 0
  fi

  local sequence version label image pkg package_id image_id
  sequence=$((committed_seq + 1))
  version="$(next_chaincode_version "${committed_version}")"
  label="${CHAINCODE_NAME}_${version}"
  image="${CC_IMAGE_REPO}:${version}"
  pkg="${CC_BUILD_DIR}/${label}.tar.gz"
  if (( committed_seq > 0 )); then
    log "Upgrading ${CHAINCODE_NAME}: ${committed_version} (seq ${committed_seq}) -> ${version} (seq ${sequence})"
  else
    log "Initial deployment: ${CHAINCODE_NAME} ${version} (seq ${sequence})"
  fi

  step "Building chaincode image ${image}"
  docker build --pull -t "${image}" -t "${CC_IMAGE_REPO}:latest" "${CHAINCODE_SRC_DIR}" \
    || fatal "docker build of the chaincode failed (unit tests run inside the build)"
  image_id="$(docker image inspect -f '{{.Id}}' "${image}")"

  step "Packaging and installing"
  package_chaincode "${label}" "${pkg}"
  use_peer 0
  package_id="$(peer lifecycle chaincode calculatepackageid "${pkg}")" || fatal "Unable to calculate package id"
  log "Package id: ${package_id}"
  install_on_peers "${pkg}" "${package_id}"

  step "Approving for ${PEER_MSP}"
  set_orderer_args 0
  if org_has_approved "${version}" "${sequence}"; then
    log "${PEER_MSP} already approved ${version} (seq ${sequence})"
  else
    use_peer 0
    retry 5 5 peer lifecycle chaincode approveformyorg "${ORDERER_ARGS[@]}" \
      --channelID "${CHANNEL_NAME}" --name "${CHAINCODE_NAME}" --version "${version}" \
      --package-id "${package_id}" --sequence "${sequence}" ${POLICY_ARGS[@]+"${POLICY_ARGS[@]}"} \
      || fatal "approveformyorg failed"
  fi
  org_has_approved "${version}" "${sequence}" || fatal "Commit readiness check failed for ${PEER_MSP}"
  success "Approved"

  # The running container must serve the new package id before peers dial it.
  # During an upgrade this swap causes a few seconds of unavailability; the
  # web app queues and retries anchoring, so no request is lost.
  step "Starting chaincode service container"
  start_chaincode_container "${package_id}" "${image}"

  step "Committing definition"
  set_peer_target_args
  use_peer 0
  retry 5 5 peer lifecycle chaincode commit "${ORDERER_ARGS[@]}" \
    --channelID "${CHANNEL_NAME}" --name "${CHAINCODE_NAME}" --version "${version}" \
    --sequence "${sequence}" ${POLICY_ARGS[@]+"${POLICY_ARGS[@]}"} "${PEER_TARGET_ARGS[@]}" \
    || fatal "Chaincode commit failed"

  committed="$(query_committed_json)"
  [[ "$(jq -r '.sequence // 0' <<<"${committed}")" == "${sequence}" ]] || fatal "Committed sequence mismatch after commit"
  write_chaincode_state "${package_id}" "${image}" "${image_id}" "${source_hash}" "${sequence}" "${version}"

  log "Waiting for the chaincode to answer"
  local ping
  if ping="$(retry 20 3 ping_chaincode)"; then
    success "Chaincode ${CHAINCODE_NAME} ${version} (seq ${sequence}) committed. Ping: ${ping}"
    if ! jq -e '.canIssue == true' >/dev/null 2>&1 <<<"${ping}"; then
      warn "The app identity cannot issue documents (check safedocs.role attribute / SAFEDOCS_ISSUER_MSPS)"
    fi
  else
    warn "Chaincode committed but did not answer Ping; check 'docker logs safedocs-chaincode'"
  fi
}

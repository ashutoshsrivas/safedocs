#!/usr/bin/env bash
# Operational commands: prereq, up, export-identity, status, down, clean,
# backup and restore. Sourced by network.sh.

# ------------------------------------------------------------------ prereq
detect_platform() {
  local os arch
  os="$(uname -s | tr '[:upper:]' '[:lower:]')"
  case "${os}" in
    linux|darwin) ;;
    *) fatal "Unsupported OS '${os}' (linux or darwin required)" ;;
  esac
  arch="$(uname -m)"
  case "${arch}" in
    x86_64|amd64) arch="amd64" ;;
    aarch64|arm64) arch="arm64" ;;
    *) fatal "Unsupported CPU architecture '${arch}'" ;;
  esac
  PLATFORM_OS="${os}"
  PLATFORM_ARCH="${arch}"
}

check_docker() {
  require_cmd docker
  docker info >/dev/null 2>&1 \
    || fatal "Cannot talk to the Docker daemon. Is it running and is '$(id -un)' in the 'docker' group?"
  docker compose version >/dev/null 2>&1 \
    || fatal "Docker Compose v2 ('docker compose') is required. Install the docker-compose-plugin package."
}

check_binaries() {
  local bin
  for bin in peer configtxgen osnadmin fabric-ca-client; do
    [[ -x "${FABRIC_BIN_DIR}/bin/${bin}" ]] || fatal "Missing ${FABRIC_BIN_DIR}/bin/${bin}. Run './network.sh prereq' first."
  done
  [[ -f "${FABRIC_BIN_DIR}/config/core.yaml" ]] || fatal "Missing ${FABRIC_BIN_DIR}/config/core.yaml. Run './network.sh prereq'."
  export PATH="${FABRIC_BIN_DIR}/bin:${PATH}"
}

prereq() {
  step "Checking prerequisites"
  require_cmd curl tar openssl jq awk sed
  check_docker
  detect_platform
  success "docker $(docker version -f '{{.Server.Version}}' 2>/dev/null), $(docker compose version --short 2>/dev/null | sed 's/^/compose /'), jq, openssl, curl"

  local stamp="${FABRIC_VERSION}/${CA_VERSION}/${PLATFORM_OS}-${PLATFORM_ARCH}"
  if [[ -f "${FABRIC_BIN_DIR}/.versions" && "$(cat "${FABRIC_BIN_DIR}/.versions")" == "${stamp}" ]] \
      && [[ -x "${FABRIC_BIN_DIR}/bin/peer" && -x "${FABRIC_BIN_DIR}/bin/fabric-ca-client" ]]; then
    log "Fabric ${FABRIC_VERSION} / CA ${CA_VERSION} binaries already installed in ${FABRIC_BIN_DIR}"
  else
    step "Downloading Fabric ${FABRIC_VERSION} and Fabric CA ${CA_VERSION} binaries (${PLATFORM_OS}-${PLATFORM_ARCH})"
    local tmp fabric_url ca_url
    tmp="$(mktemp -d)"
    fabric_url="https://github.com/hyperledger/fabric/releases/download/v${FABRIC_VERSION}/hyperledger-fabric-${PLATFORM_OS}-${PLATFORM_ARCH}-${FABRIC_VERSION}.tar.gz"
    ca_url="https://github.com/hyperledger/fabric-ca/releases/download/v${CA_VERSION}/hyperledger-fabric-ca-${PLATFORM_OS}-${PLATFORM_ARCH}-${CA_VERSION}.tar.gz"
    curl -fL --retry 3 --retry-delay 3 -o "${tmp}/fabric.tar.gz" "${fabric_url}" || { rm -rf "${tmp}"; fatal "Download failed: ${fabric_url}"; }
    curl -fL --retry 3 --retry-delay 3 -o "${tmp}/fabric-ca.tar.gz" "${ca_url}" || { rm -rf "${tmp}"; fatal "Download failed: ${ca_url}"; }
    rm -rf "${FABRIC_BIN_DIR}"
    mkdir -p "${FABRIC_BIN_DIR}"
    tar -xzf "${tmp}/fabric.tar.gz" -C "${FABRIC_BIN_DIR}"
    tar -xzf "${tmp}/fabric-ca.tar.gz" -C "${FABRIC_BIN_DIR}"
    rm -rf "${tmp}"
    printf '%s' "${stamp}" > "${FABRIC_BIN_DIR}/.versions"
  fi
  check_binaries
  success "$(peer version 2>/dev/null | awk '/Version:/ {print "peer " $2; exit}'), $(fabric-ca-client version 2>/dev/null | awk '/Version:/ {print "fabric-ca-client " $2; exit}')"

  step "Pulling docker images"
  local image
  for image in "hyperledger/fabric-peer:${FABRIC_VERSION}" "hyperledger/fabric-orderer:${FABRIC_VERSION}" \
               "hyperledger/fabric-ca:${CA_VERSION}" "node:22-alpine"; do
    docker pull -q "${image}" >/dev/null || fatal "docker pull ${image} failed"
    log "Pulled ${image}"
  done
  success "Prerequisites satisfied"
}

# ---------------------------------------------------------------------- up
wait_for_health() {
  local name="$1" port="$2" i
  for i in $(seq 1 60); do
    if curl -sf "http://127.0.0.1:${port}/healthz" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  docker logs --tail 40 "${name}" >&2 || true
  fatal "${name} is not healthy (http://127.0.0.1:${port}/healthz)"
}

# Peer core.yaml = the release's sample config with the Docker VM endpoint disabled.
# Chaincode runs as an external service (ccaas), so peers never need the Docker
# socket (mounting it would give them root on the host) and /healthz stays green.
render_peer_config() {
  local src="${FABRIC_BIN_DIR}/config/core.yaml" dest="${BUILD_DIR}/peercfg/core.yaml"
  [[ -f "${src}" ]] || fatal "Missing ${src}; run './network.sh prereq'"
  mkdir -p "$(dirname "${dest}")"
  sed 's#^    endpoint: unix:///var/run/docker.sock$#    endpoint: ""#' "${src}" > "${dest}"
  grep -q '^    endpoint: ""$' "${dest}" || fatal "Could not disable the Docker VM endpoint in ${dest}"
  grep -q 'ccaas_builder' "${dest}" || fatal "${src} has no ccaas_builder external builder"
  chmod 644 "${dest}"
}

network_up() {
  check_docker
  check_binaries
  require_cmd curl openssl jq
  ensure_secrets_dir
  ensure_docker_network
  mkdir -p "${BUILD_DIR}"

  start_cas
  create_orderer_org
  create_peer_org
  render_peer_config

  step "Starting orderers and peers"
  local services=() i
  for i in "${!ORDERERS[@]}"; do services+=("$(orderer_name "${i}")"); done
  for i in "${!PEERS[@]}"; do services+=("$(peer_name "${i}")"); done
  compose up -d "${services[@]}"
  for i in "${!ORDERERS[@]}"; do wait_for_health "$(orderer_name "${i}")" "${ORDERER_OPS_PORTS[$i]}"; done
  for i in "${!PEERS[@]}"; do wait_for_health "$(peer_name "${i}")" "${PEER_OPS_PORTS[$i]}"; done
  restore_chaincode_container
  success "Network is up (all ports bound to 127.0.0.1, docker network ${DOCKER_NETWORK})"
}

# ---------------------------------------------------------- export-identity
export_identity() {
  local uid=""
  while (( $# > 0 )); do
    case "$1" in
      --uid) [[ $# -ge 2 ]] || fatal "--uid needs a value"; uid="$2"; shift 2 ;;
      --uid=*) uid="${1#--uid=}"; shift ;;
      *) fatal "Unknown option '$1' for export-identity" ;;
    esac
  done
  step "Exporting application identity to ${APP_IDENTITY_DIR}"
  local msp="${APP_MSP}"
  [[ -s "${msp}/signcerts/cert.pem" ]] || fatal "App identity not enrolled yet; run './network.sh up' first."
  local keys=( "${msp}"/keystore/* )
  (( ${#keys[@]} == 1 )) || fatal "Expected exactly one private key in ${msp}/keystore"

  # A previous --uid export hands the folder to the container user; take it back first.
  if [[ -d "${APP_IDENTITY_DIR}" && ! -w "${APP_IDENTITY_DIR}" ]]; then
    docker_root_sh "${APP_IDENTITY_DIR}:/identity" "chown -R $(id -u):$(id -g) /identity"
  fi
  mkdir -p "${APP_IDENTITY_DIR}"
  chmod 700 "${APP_IDENTITY_DIR}"
  ( umask 077
    cp "${msp}/signcerts/cert.pem" "${APP_IDENTITY_DIR}/cert.pem"
    cp "${keys[0]}" "${APP_IDENTITY_DIR}/key.pem"
    cp "${PEER_TLS_CA}" "${APP_IDENTITY_DIR}/tls-ca.pem"
    {
      printf '# Generated by network.sh export-identity on %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
      printf 'FABRIC_MSP_ID=%s\n' "${PEER_MSP}"
      printf 'FABRIC_CHANNEL=%s\n' "${CHANNEL_NAME}"
      printf 'FABRIC_CHAINCODE=%s\n' "${CHAINCODE_NAME}"
      printf 'FABRIC_PEERS=%s\n' "$(peer_name 0):${PEER_PORTS[0]},$(peer_name 1):${PEER_PORTS[1]}"
      printf '# Credentials: cert.pem (signcert), key.pem (private key), tls-ca.pem (peer TLS root CA).\n'
      printf '# Apps on the docker network %s use FABRIC_PEERS as-is; apps on the host can use\n' "${DOCKER_NETWORK}"
      printf '# localhost:%s,localhost:%s (TLS SAN localhost) instead.\n' "${PEER_PORTS[0]}" "${PEER_PORTS[1]}"
    } > "${APP_IDENTITY_DIR}/fabric.env"
  )
  chmod 600 "${APP_IDENTITY_DIR}"/*

  if [[ -n "${uid}" ]]; then
    [[ "${uid}" =~ ^[0-9]+(:[0-9]+)?$ ]] || fatal "--uid expects <uid> or <uid>:<gid>"
    docker_root_sh "${APP_IDENTITY_DIR}:/identity" "chown -R ${uid} /identity && chmod 700 /identity && chmod 600 /identity/*"
    log "Ownership set to ${uid} (for the web app container user)"
  fi

  local subject expiry
  # Read from the enrolled MSP copy: the exported files may now belong to another UID.
  subject="$(openssl x509 -in "${msp}/signcerts/cert.pem" -noout -subject 2>/dev/null || true)"
  expiry="$(openssl x509 -in "${msp}/signcerts/cert.pem" -noout -enddate 2>/dev/null | cut -d= -f2 || true)"
  success "Exported ${APP_IDENTITY_NAME} (${subject#subject=}; expires ${expiry})"
  log "Files: cert.pem key.pem tls-ca.pem fabric.env (mode 600)"
}

# ------------------------------------------------------------------ status
cert_expiry_line() {
  local label="$1" file="$2" end
  if [[ -f "${file}" ]]; then
    end="$(openssl x509 -in "${file}" -noout -enddate 2>/dev/null | cut -d= -f2)"
    printf '  %-42s %s\n' "${label}" "${end:-unreadable}"
  fi
}

network_status() {
  check_docker
  check_binaries
  step "Containers"
  compose ps --format 'table {{.Name}}\t{{.State}}\t{{.Status}}' || true

  step "Health (operations endpoints)"
  local i body
  for i in "${!ORDERERS[@]}"; do
    body="$(curl -s --max-time 3 "http://127.0.0.1:${ORDERER_OPS_PORTS[$i]}/healthz" || true)"
    printf '  %-32s %s\n' "$(orderer_name "${i}")" "${body:-unreachable}"
  done
  for i in "${!PEERS[@]}"; do
    body="$(curl -s --max-time 3 "http://127.0.0.1:${PEER_OPS_PORTS[$i]}/healthz" || true)"
    printf '  %-32s %s\n' "$(peer_name "${i}")" "${body:-unreachable}"
  done

  step "Channel ${CHANNEL_NAME}"
  local info
  for i in "${!PEERS[@]}"; do
    use_peer "${i}"
    info="$(peer channel getinfo -c "${CHANNEL_NAME}" 2>/dev/null | sed -n 's/^Blockchain info: //p' || true)"
    if [[ -n "${info}" ]]; then
      printf '  %-32s height=%s\n' "$(peer_name "${i}")" "$(jq -r '.height' <<<"${info}" 2>/dev/null || echo '?')"
    else
      printf '  %-32s %s\n' "$(peer_name "${i}")" "not joined / unreachable"
    fi
  done
  for i in "${!ORDERERS[@]}"; do
    set_osnadmin_args "${i}"
    info="$(osnadmin channel list --channelID "${CHANNEL_NAME}" "${OSNADMIN_ARGS[@]}" 2>/dev/null | sed '1{/^Status:/d;}' || true)"
    if jq -e . >/dev/null 2>&1 <<<"${info}"; then
      printf '  %-32s %s\n' "$(orderer_name "${i}")" "$(jq -r '"height=\(.height) relation=\(.consensusRelation) status=\(.status)"' <<<"${info}")"
    else
      printf '  %-32s %s\n' "$(orderer_name "${i}")" "not joined / unreachable"
    fi
  done

  step "Chaincode ${CHAINCODE_NAME}"
  local committed
  committed="$(query_committed_json)"
  if [[ -n "${committed}" ]]; then
    jq -r '"  version=\(.version) sequence=\(.sequence) approvals=\(.approvals | tostring)"' <<<"${committed}" 2>/dev/null || printf '%s\n' "${committed}"
  else
    printf '  not committed\n'
  fi
  read_chaincode_state
  if [[ -n "${STATE_CHAINCODE_ID}" ]]; then
    printf '  package id: %s\n' "${STATE_CHAINCODE_ID}"
    local running_image
    running_image="$(docker inspect -f '{{.Image}}' safedocs-chaincode 2>/dev/null || true)"
    if [[ -n "${STATE_IMAGE_ID}" && "${running_image}" == "${STATE_IMAGE_ID}" ]]; then
      printf '  container image matches deployed build (%s)\n' "${STATE_IMAGE_ID:7:12}"
    elif [[ -n "${running_image}" ]]; then
      warn "  running chaincode image ${running_image:7:12} differs from deployed build ${STATE_IMAGE_ID:7:12}"
    fi
  fi
  local ping
  if ping="$(ping_chaincode)"; then
    printf '  Ping (as %s): %s\n' "${APP_IDENTITY_NAME}" "${ping}"
  else
    printf '  Ping: chaincode not reachable\n'
  fi

  step "Certificate expiry"
  for i in "${!ORDERERS[@]}"; do
    cert_expiry_line "$(orderer_name "${i}") (tls)" "${ORDERER_ORG_DIR}/orderers/$(orderer_name "${i}")/tls/server.crt"
  done
  for i in "${!PEERS[@]}"; do
    cert_expiry_line "$(peer_name "${i}") (tls)" "${PEER_ORG_DIR}/peers/$(peer_name "${i}")/tls/server.crt"
  done
  cert_expiry_line "${APP_IDENTITY_NAME} (signcert)" "${APP_MSP}/signcerts/cert.pem"
  cert_expiry_line "Admin@${PEER_DOMAIN} (signcert)" "${PEER_ADMIN_MSP}/signcerts/cert.pem"
}

# -------------------------------------------------------------------- down
network_down() {
  check_docker
  step "Stopping the network (ledger data, crypto material and secrets are kept)"
  compose down
  success "Stopped. Run './network.sh up' to start again."
}

# ------------------------------------------------------------------- clean
network_clean() {
  if [[ "${1:-}" != "--yes" ]]; then
    fatal "'clean' permanently destroys the ledger, crypto material and secrets. Re-run as './network.sh clean --yes'."
  fi
  check_docker
  step "Destroying containers, ledger volumes, crypto material and secrets"
  compose down -v --remove-orphans || true
  # Files created by the CA containers are root-owned on Linux.
  docker_root_sh "${NETWORK_DIR}:/net" \
    'rm -rf /net/organizations /net/channel-artifacts /net/build /net/app-identity /net/.secrets' \
    || rm -rf "${ORGS_DIR}" "${ARTIFACTS_DIR}" "${BUILD_DIR}" "${APP_IDENTITY_DIR}" "${SECRETS_DIR}"
  if docker network inspect "${DOCKER_NETWORK}" >/dev/null 2>&1; then
    docker network rm "${DOCKER_NETWORK}" >/dev/null 2>&1 \
      || warn "Docker network ${DOCKER_NETWORK} is still used by other containers (e.g. the web app); left in place"
  fi
  success "Clean complete (chaincode images and ${BACKUP_DIR} were kept)"
}

# ------------------------------------------------------------------ backup
LEDGER_VOLUMES=(safedocs_orderer0 safedocs_orderer1 safedocs_orderer2 safedocs_peer0_geu safedocs_peer1_geu)

network_backup() {
  check_docker
  mkdir -p "${BACKUP_DIR}"
  chmod 700 "${BACKUP_DIR}"
  local ts archive
  ts="$(date -u +%Y%m%dT%H%M%SZ)"
  archive="safedocs-fabric-${ts}.tar.gz"

  local mounts=(-v "${NETWORK_DIR}:/backup-src/network:ro" -v "${BACKUP_DIR}:/backup-out")
  local volume
  for volume in "${LEDGER_VOLUMES[@]}"; do
    if docker volume inspect "${volume}" >/dev/null 2>&1; then
      mounts+=(-v "${volume}:/backup-src/volumes/${volume}:ro")
    fi
  done

  step "Stopping nodes for a consistent snapshot"
  local running
  running="$(compose ps --services --status running 2>/dev/null || true)"
  if [[ -n "${running}" ]]; then
    compose stop
  fi

  step "Writing ${BACKUP_DIR}/${archive}"
  local rc=0
  docker run --rm --entrypoint sh "${mounts[@]}" "hyperledger/fabric-ca:${CA_VERSION}" -c "
    set -e
    cd /backup-src
    items=''
    for p in network/organizations network/.secrets network/channel-artifacts network/build network/app-identity network/.env volumes; do
      [ -e \"\$p\" ] && items=\"\$items \$p\"
    done
    tar -czf /backup-out/${archive} \$items
    chown $(id -u):$(id -g) /backup-out/${archive}
    chmod 600 /backup-out/${archive}
  " || rc=$?

  if [[ -n "${running}" ]]; then
    step "Restarting nodes"
    # shellcheck disable=SC2086  # service names never contain spaces
    compose start ${running} || warn "Some services failed to restart; run './network.sh up'"
  fi
  (( rc == 0 )) || fatal "Backup failed (exit ${rc})"
  success "Backup written to ${BACKUP_DIR}/${archive} (contains private keys and secrets: store it encrypted, off-host)"
}

# ----------------------------------------------------------------- restore
network_restore() {
  local file="${1:-}" confirm="${2:-}"
  [[ -n "${file}" && -f "${file}" ]] || fatal "Usage: ./network.sh restore <backup.tar.gz> --yes"
  [[ "${confirm}" == "--yes" ]] || fatal "'restore' replaces the current ledger and crypto material. Re-run with --yes."
  check_docker
  file="$(cd "$(dirname "${file}")" && pwd)/$(basename "${file}")"

  step "Stopping and removing current containers and ledger volumes"
  compose down -v --remove-orphans || true
  ensure_docker_network

  local mounts=(-v "${NETWORK_DIR}:/restore/network" -v "${file}:/restore-in/backup.tar.gz:ro")
  local volume
  for volume in "${LEDGER_VOLUMES[@]}"; do
    docker volume create "${volume}" >/dev/null
    mounts+=(-v "${volume}:/restore/volumes/${volume}")
  done

  step "Restoring from ${file}"
  docker run --rm --entrypoint sh "${mounts[@]}" "hyperledger/fabric-ca:${CA_VERSION}" -c "
    set -e
    rm -rf /restore/network/organizations /restore/network/.secrets /restore/network/channel-artifacts /restore/network/build /restore/network/app-identity
    mkdir -p /tmp/extract
    tar -xzf /restore-in/backup.tar.gz -C /tmp/extract
    cp -a /tmp/extract/network/. /restore/network/
    if [ -d /tmp/extract/volumes ]; then
      for v in /tmp/extract/volumes/*; do
        name=\$(basename \"\$v\")
        [ -d \"/restore/volumes/\$name\" ] && cp -a \"\$v/.\" \"/restore/volumes/\$name/\"
      done
    fi
    chown -R $(id -u):$(id -g) /restore/network/.secrets /restore/network/build /restore/network/app-identity 2>/dev/null || true
    chown -R $(id -u):$(id -g) /restore/network/organizations/peerOrganizations /restore/network/organizations/ordererOrganizations /restore/network/organizations/ca-admin 2>/dev/null || true
  " || fatal "Restore failed"
  success "Files restored; starting the network"
  network_up
}

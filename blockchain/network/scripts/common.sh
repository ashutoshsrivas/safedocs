#!/usr/bin/env bash
# Shared paths, logging and helpers for network.sh. Sourced, never executed.
# shellcheck disable=SC2034  # variables are consumed by the other scripts

NETWORK_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BLOCKCHAIN_DIR="$(cd "${NETWORK_DIR}/.." && pwd)"
CHAINCODE_SRC_DIR="${BLOCKCHAIN_DIR}/chaincode/safedocs"
FABRIC_BIN_DIR="${BLOCKCHAIN_DIR}/fabric-bin"
BACKUP_DIR="${BLOCKCHAIN_DIR}/backups"

COMPOSE_DIR="${NETWORK_DIR}/compose"
CONFIGTX_DIR="${NETWORK_DIR}/configtx"
ORGS_DIR="${NETWORK_DIR}/organizations"
ARTIFACTS_DIR="${NETWORK_DIR}/channel-artifacts"
SECRETS_DIR="${NETWORK_DIR}/.secrets"
BUILD_DIR="${NETWORK_DIR}/build"
APP_IDENTITY_DIR="${NETWORK_DIR}/app-identity"
CHAINCODE_STATE_FILE="${BUILD_DIR}/chaincode.env"

DOCKER_NETWORK="safedocs_fabric"

# Organisation constants (part of the contract with the web app).
ORDERER_DOMAIN="safedocs.internal"
ORDERER_MSP="OrdererMSP"
ORDERER_ORG_DIR="${ORGS_DIR}/ordererOrganizations/${ORDERER_DOMAIN}"
ORDERERS=(orderer0 orderer1 orderer2)
ORDERER_PORTS=(7050 8050 9050)
ORDERER_ADMIN_PORTS=(7053 8053 9053)
ORDERER_OPS_PORTS=(9443 9444 9445)

PEER_DOMAIN="geu.safedocs.internal"
PEER_MSP="GraphicEraMSP"
PEER_ORG_DIR="${ORGS_DIR}/peerOrganizations/${PEER_DOMAIN}"
PEERS=(peer0 peer1)
PEER_PORTS=(7051 8051)
PEER_OPS_PORTS=(9446 9447)

APP_IDENTITY_NAME="safedocs-app"

# ----------------------------------------------------------------- logging
if [[ -t 1 ]]; then
  C_RESET=$'\033[0m'; C_RED=$'\033[0;31m'; C_GREEN=$'\033[0;32m'
  C_YELLOW=$'\033[0;33m'; C_BLUE=$'\033[0;34m'; C_BOLD=$'\033[1m'
else
  C_RESET=""; C_RED=""; C_GREEN=""; C_YELLOW=""; C_BLUE=""; C_BOLD=""
fi

log()     { printf '%s[%s]%s %s\n' "${C_BLUE}" "$(date +%H:%M:%S)" "${C_RESET}" "$*"; }
step()    { printf '\n%s==> %s%s\n' "${C_BOLD}" "$*" "${C_RESET}"; }
success() { printf '%s✔ %s%s\n' "${C_GREEN}" "$*" "${C_RESET}"; }
warn()    { printf '%s! %s%s\n' "${C_YELLOW}" "$*" "${C_RESET}" >&2; }
fatal()   { printf '%s✘ %s%s\n' "${C_RED}" "$*" "${C_RESET}" >&2; exit 1; }

# ----------------------------------------------------------------- helpers
require_cmd() {
  local cmd
  for cmd in "$@"; do
    command -v "${cmd}" >/dev/null 2>&1 || fatal "Required command '${cmd}' not found. Run './network.sh prereq' or install it."
  done
}

# Loads KEY=VALUE pairs without evaluating them (values such as
# OR('GraphicEraMSP.peer') would be a syntax error if the file were sourced).
load_env() {
  local env_file="${NETWORK_DIR}/.env"
  if [[ ! -f "${env_file}" ]]; then
    cp "${NETWORK_DIR}/.env.example" "${env_file}"
    log "Created ${env_file} from .env.example"
  fi
  local line key value
  while IFS= read -r line || [[ -n "${line}" ]]; do
    line="${line%$'\r'}"
    [[ -z "${line//[[:space:]]/}" || "${line}" =~ ^[[:space:]]*# ]] && continue
    [[ "${line}" == *=* ]] || continue
    key="${line%%=*}"
    value="${line#*=}"
    key="${key//[[:space:]]/}"
    [[ "${key}" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || { warn "Ignoring invalid .env key '${key}'"; continue; }
    # Strip one pair of surrounding quotes.
    if [[ "${value}" =~ ^\"(.*)\"$ || "${value}" =~ ^\'(.*)\'$ ]]; then
      value="${BASH_REMATCH[1]}"
    fi
    # Real environment variables win over the file.
    if [[ -z "${!key+x}" ]]; then
      export "${key}=${value}"
    fi
  done < "${env_file}"

  export FABRIC_VERSION="${FABRIC_VERSION:-2.5.16}"
  export CA_VERSION="${CA_VERSION:-1.5.22}"
  export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-safedocs-fabric}"
  export CHANNEL_NAME="${CHANNEL_NAME:-safedocs}"
  export CHAINCODE_NAME="${CHAINCODE_NAME:-safedocs}"
  export CHAINCODE_VERSION="${CHAINCODE_VERSION:-1.0}"
  export ENDORSEMENT_POLICY="${ENDORSEMENT_POLICY-OR('GraphicEraMSP.peer')}"
  export SAFEDOCS_ISSUER_MSPS="${SAFEDOCS_ISSUER_MSPS:-GraphicEraMSP}"
  export CERT_EXPIRY="${CERT_EXPIRY:-43800h}"
  export FABRIC_LOGGING_SPEC="${FABRIC_LOGGING_SPEC:-INFO}"

  if [[ -d "${FABRIC_BIN_DIR}/bin" ]]; then
    export PATH="${FABRIC_BIN_DIR}/bin:${PATH}"
  fi
}

# Every compose call uses all files so the project is always seen as a whole
# (no orphan warnings, consistent `ps`/`stop`).
compose() {
  docker compose \
    --project-name "${COMPOSE_PROJECT_NAME}" \
    --project-directory "${COMPOSE_DIR}" \
    -f "${COMPOSE_DIR}/compose-ca.yaml" \
    -f "${COMPOSE_DIR}/compose-net.yaml" \
    -f "${COMPOSE_DIR}/compose-chaincode.yaml" \
    "$@"
}

ensure_docker_network() {
  if ! docker network inspect "${DOCKER_NETWORK}" >/dev/null 2>&1; then
    docker network create --driver bridge "${DOCKER_NETWORK}" >/dev/null
    log "Created docker network ${DOCKER_NETWORK}"
  fi
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum | awk '{print $1}'
  else
    shasum -a 256 | awk '{print $1}'
  fi
}

# retry <attempts> <delay-seconds> <command...>
retry() {
  local attempts="$1" delay="$2" n=1
  shift 2
  until "$@"; do
    if (( n >= attempts )); then
      return 1
    fi
    n=$((n + 1))
    sleep "${delay}"
  done
}

# Returns (creating on first use) a random secret stored in .secrets/<name>.
secret() {
  local name="$1" file="${SECRETS_DIR}/$1"
  if [[ ! -s "${file}" ]]; then
    ( umask 077; mkdir -p "${SECRETS_DIR}" "$(dirname "${file}")"; openssl rand -hex 20 > "${file}" )
    chmod 700 "${SECRETS_DIR}" "$(dirname "${file}")"
  fi
  chmod 600 "${file}"
  tr -d '\n' < "${file}"
}

ensure_secrets_dir() {
  mkdir -p "${SECRETS_DIR}"
  chmod 700 "${SECRETS_DIR}"
}

# Runs a shell snippet as root inside a throw-away container. Used for files
# created by containers (root-owned on Linux) during backup and clean.
docker_root_sh() {
  local mount="$1"
  shift
  docker run --rm --entrypoint sh -v "${mount}" "hyperledger/fabric-ca:${CA_VERSION}" -c "$*"
}

container_running() {
  [[ "$(docker inspect -f '{{.State.Running}}' "$1" 2>/dev/null || true)" == "true" ]]
}

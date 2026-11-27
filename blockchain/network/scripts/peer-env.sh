#!/usr/bin/env bash
# Environment helpers for the peer / osnadmin CLIs (run on the host against the
# 127.0.0.1-bound ports). Sourced by network.sh.

ORDERER_CA="${ORDERER_ORG_DIR}/tlsca/tlsca.${ORDERER_DOMAIN}-cert.pem"
PEER_TLS_CA="${PEER_ORG_DIR}/tlsca/tlsca.${PEER_DOMAIN}-cert.pem"
PEER_ADMIN_MSP="${PEER_ORG_DIR}/users/Admin@${PEER_DOMAIN}/msp"
APP_MSP="${PEER_ORG_DIR}/users/${APP_IDENTITY_NAME}@${PEER_DOMAIN}/msp"

# The peer CLI reads core.yaml from FABRIC_CFG_PATH.
use_peer_cli_config() {
  [[ -f "${FABRIC_BIN_DIR}/config/core.yaml" ]] || fatal "Fabric CLI config missing; run './network.sh prereq' first."
  export FABRIC_CFG_PATH="${FABRIC_BIN_DIR}/config"
}

# configtxgen reads configtx.yaml from FABRIC_CFG_PATH.
use_configtx_config() {
  export FABRIC_CFG_PATH="${CONFIGTX_DIR}"
}

# use_peer <index> [admin|app]  (index into PEERS)
use_peer() {
  local index="$1" identity="${2:-admin}"
  use_peer_cli_config
  export CORE_PEER_TLS_ENABLED=true
  export CORE_PEER_LOCALMSPID="${PEER_MSP}"
  export CORE_PEER_TLS_ROOTCERT_FILE="${PEER_TLS_CA}"
  export CORE_PEER_ADDRESS="localhost:${PEER_PORTS[$index]}"
  if [[ "${identity}" == "app" ]]; then
    export CORE_PEER_MSPCONFIGPATH="${APP_MSP}"
  else
    export CORE_PEER_MSPCONFIGPATH="${PEER_ADMIN_MSP}"
  fi
}

peer_name() {
  printf '%s.%s' "${PEERS[$1]}" "${PEER_DOMAIN}"
}

orderer_name() {
  printf '%s.%s' "${ORDERERS[$1]}" "${ORDERER_DOMAIN}"
}

# Sets ORDERER_ARGS: flags for peer commands that talk to the ordering service.
set_orderer_args() {
  local index="${1:-0}"
  ORDERER_ARGS=(
    -o "localhost:${ORDERER_PORTS[$index]}"
    --ordererTLSHostnameOverride "$(orderer_name "${index}")"
    --tls --cafile "${ORDERER_CA}"
  )
}

# Sets OSNADMIN_ARGS: mutual-TLS flags for osnadmin against orderer <index>.
set_osnadmin_args() {
  local index="$1"
  local tls_dir
  tls_dir="${ORDERER_ORG_DIR}/orderers/$(orderer_name "${index}")/tls"
  OSNADMIN_ARGS=(
    -o "localhost:${ORDERER_ADMIN_PORTS[$index]}"
    --ca-file "${ORDERER_CA}"
    --client-cert "${tls_dir}/server.crt"
    --client-key "${tls_dir}/server.key"
  )
}

# Sets PEER_TARGET_ARGS: --peerAddresses/--tlsRootCertFiles for every peer.
set_peer_target_args() {
  local i
  PEER_TARGET_ARGS=()
  for i in "${!PEERS[@]}"; do
    PEER_TARGET_ARGS+=(--peerAddresses "localhost:${PEER_PORTS[$i]}" --tlsRootCertFiles "${PEER_TLS_CA}")
  done
}

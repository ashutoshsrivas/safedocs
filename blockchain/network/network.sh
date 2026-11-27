#!/usr/bin/env bash
#
# SafeDocs Hyperledger Fabric network manager.
#
#   ./network.sh all                 prereq + up + channel + deploy + export-identity
#   ./network.sh prereq              check tools, download Fabric/CA binaries, pull images
#   ./network.sh up                  start CAs, enroll identities (first run), start nodes
#   ./network.sh channel             create channel and join orderers + peers
#   ./network.sh deploy [--force]    build/install/approve/commit chaincode (auto-upgrade)
#   ./network.sh export-identity [--uid UID[:GID]]
#                                    write app-identity/{cert,key,tls-ca}.pem + fabric.env
#   ./network.sh status              containers, health, heights, chaincode, cert expiry
#   ./network.sh down                stop and remove containers, KEEP all data
#   ./network.sh clean --yes         destroy containers, ledger volumes, crypto and secrets
#   ./network.sh backup              snapshot crypto, secrets and ledgers to ../backups/
#   ./network.sh restore FILE --yes  restore a snapshot made by `backup`
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/common.sh
source "${SCRIPT_DIR}/scripts/common.sh"
# shellcheck source=scripts/peer-env.sh
source "${SCRIPT_DIR}/scripts/peer-env.sh"
# shellcheck source=scripts/ca.sh
source "${SCRIPT_DIR}/scripts/ca.sh"
# shellcheck source=scripts/channel.sh
source "${SCRIPT_DIR}/scripts/channel.sh"
# shellcheck source=scripts/chaincode.sh
source "${SCRIPT_DIR}/scripts/chaincode.sh"
# shellcheck source=scripts/ops.sh
source "${SCRIPT_DIR}/scripts/ops.sh"

usage() {
  sed -n '3,17p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

on_error() {
  local exit_code=$? line=$1
  printf '%s✘ network.sh failed (exit %s) near line %s of %s%s\n' "${C_RED}" "${exit_code}" "${line}" "${BASH_SOURCE[1]:-network.sh}" "${C_RESET}" >&2
}
trap 'on_error ${LINENO}' ERR

main() {
  local command="${1:-}"
  [[ $# -gt 0 ]] && shift
  case "${command}" in
    -h|--help|help|"")
      usage
      [[ -n "${command}" ]] || exit 1
      return 0
      ;;
  esac

  load_env

  case "${command}" in
    prereq)
      prereq
      ;;
    up)
      network_up
      ;;
    channel)
      check_docker
      check_binaries
      create_channel
      ;;
    deploy|deploycc)
      check_docker
      check_binaries
      deploy_chaincode "${1:-}"
      ;;
    export-identity)
      export_identity "$@"
      ;;
    status)
      network_status
      ;;
    down)
      network_down
      ;;
    clean)
      network_clean "${1:-}"
      ;;
    backup)
      network_backup
      ;;
    restore)
      network_restore "${1:-}" "${2:-}"
      ;;
    all)
      prereq
      network_up
      create_channel
      deploy_chaincode "${1:-}"
      export_identity
      step "SafeDocs blockchain is ready"
      log "App identity: ${APP_IDENTITY_DIR} (see fabric.env)"
      log "Next: point the web app at it, then run './network.sh status' any time."
      ;;
    *)
      usage
      fatal "Unknown command '${command}'"
      ;;
  esac
}

main "$@"

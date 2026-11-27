#!/usr/bin/env bash
# Application channel creation without a system channel (Fabric 2.3+ channel
# participation API). Mirrors fabric-samples createChannel.sh. Sourced.

CHANNEL_BLOCK="${ARTIFACTS_DIR}/${CHANNEL_NAME:-safedocs}.block"

create_genesis_block() {
  CHANNEL_BLOCK="${ARTIFACTS_DIR}/${CHANNEL_NAME}.block"
  if [[ -s "${CHANNEL_BLOCK}" ]]; then
    log "Channel genesis block already exists: ${CHANNEL_BLOCK}"
    return 0
  fi
  mkdir -p "${ARTIFACTS_DIR}"
  use_configtx_config
  configtxgen -profile ChannelUsingRaft -outputBlock "${CHANNEL_BLOCK}" -channelID "${CHANNEL_NAME}" \
    || fatal "configtxgen failed to create the ${CHANNEL_NAME} genesis block"
  success "Created genesis block for channel ${CHANNEL_NAME}"
}

orderer_has_channel() {
  local index="$1" output
  set_osnadmin_args "${index}"
  output="$(osnadmin channel list "${OSNADMIN_ARGS[@]}" 2>&1 || true)"
  grep -Eq "\"name\": *\"${CHANNEL_NAME}\"" <<<"${output}"
}

join_orderers() {
  local i attempt output=""
  for i in "${!ORDERERS[@]}"; do
    if orderer_has_channel "${i}"; then
      log "$(orderer_name "${i}") already participates in ${CHANNEL_NAME}"
      continue
    fi
    set_osnadmin_args "${i}"
    for attempt in $(seq 1 10); do
      # osnadmin may exit 0 on HTTP errors, so success is judged by listing.
      output="$(osnadmin channel join --channelID "${CHANNEL_NAME}" --config-block "${CHANNEL_BLOCK}" "${OSNADMIN_ARGS[@]}" 2>&1 || true)"
      if orderer_has_channel "${i}"; then
        break
      fi
      sleep 3
    done
    if ! orderer_has_channel "${i}"; then
      printf '%s\n' "${output}" >&2
      fatal "$(orderer_name "${i}") failed to join ${CHANNEL_NAME}"
    fi
    success "$(orderer_name "${i}") joined ${CHANNEL_NAME}"
  done
}

peer_has_channel() {
  use_peer "$1"
  peer channel list 2>/dev/null | grep -qx "${CHANNEL_NAME}"
}

join_peers() {
  local i
  for i in "${!PEERS[@]}"; do
    if peer_has_channel "${i}"; then
      log "$(peer_name "${i}") already joined ${CHANNEL_NAME}"
      continue
    fi
    use_peer "${i}"
    retry 10 3 peer channel join -b "${CHANNEL_BLOCK}" \
      || fatal "$(peer_name "${i}") failed to join ${CHANNEL_NAME}"
    success "$(peer_name "${i}") joined ${CHANNEL_NAME}"
  done
}

wait_for_raft_leader() {
  local i output
  for i in $(seq 1 30); do
    set_osnadmin_args 0
    output="$(osnadmin channel list --channelID "${CHANNEL_NAME}" "${OSNADMIN_ARGS[@]}" 2>&1 || true)"
    if grep -Eq '"status": *"active"' <<<"${output}"; then
      return 0
    fi
    sleep 2
  done
  warn "Raft cluster for ${CHANNEL_NAME} not reported active yet; continuing"
}

create_channel() {
  step "Creating channel '${CHANNEL_NAME}'"
  require_cmd configtxgen osnadmin peer
  create_genesis_block
  join_orderers
  wait_for_raft_leader
  join_peers
  success "Channel ${CHANNEL_NAME} ready (anchor peers come from the genesis block)"
}

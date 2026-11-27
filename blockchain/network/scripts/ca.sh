#!/usr/bin/env bash
# Fabric CA bootstrap, identity registration and enrollment (test-network
# registerEnroll.sh pattern, with random secrets). Sourced by network.sh.

CA_LOG="${BUILD_DIR}/logs/fabric-ca-client.log"

# ca_settings <org>  -> sets CA_* variables for "geu" or "orderer"
ca_settings() {
  case "$1" in
    geu)
      CA_KEY="geu"; CA_NAME="ca-geu"; CA_PORT=7054; CA_OPS_PORT=17054
      CA_CN="ca.${PEER_DOMAIN}"; CA_CONTAINER="ca_geu"; CA_ORG="Graphic Era"; CA_AFFILIATION="geu"
      ;;
    orderer)
      CA_KEY="orderer"; CA_NAME="ca-orderer"; CA_PORT=9054; CA_OPS_PORT=19054
      CA_CN="ca.${ORDERER_DOMAIN}"; CA_CONTAINER="ca_orderer"; CA_ORG="SafeDocs Ordering Service"; CA_AFFILIATION="orderer"
      ;;
    *) fatal "Unknown CA '$1'" ;;
  esac
  CA_HOME="${ORGS_DIR}/fabric-ca/${CA_KEY}"
  CA_TLS_CERT="${CA_HOME}/ca-cert.pem"
  CA_ADMIN_HOME="${ORGS_DIR}/ca-admin/${CA_KEY}"
  CA_CACERT_FILE="localhost-${CA_PORT}-${CA_NAME}.pem"
}

run_ca_client() {
  mkdir -p "$(dirname "${CA_LOG}")"
  touch "${CA_LOG}" && chmod 600 "${CA_LOG}"
  if ! FABRIC_CA_CLIENT_HOME="${CA_ADMIN_HOME}" fabric-ca-client "$@" --caname "${CA_NAME}" --tls.certfiles "${CA_TLS_CERT}" >>"${CA_LOG}" 2>&1; then
    tail -n 25 "${CA_LOG}" >&2
    fatal "fabric-ca-client $1 failed against ${CA_NAME} (full log: ${CA_LOG})"
  fi
}

# Renders the CA server config (with the random bootstrap secret) once.
prepare_ca_home() {
  ca_settings "$1"
  mkdir -p "${CA_HOME}"
  local config="${CA_HOME}/fabric-ca-server-config.yaml"
  if [[ -f "${config}" ]]; then
    return 0
  fi
  local admin_pw
  admin_pw="$(secret "ca-${CA_KEY}-admin.pw")"
  ( umask 077
    sed \
      -e "s|__CA_VERSION__|${CA_VERSION}|g" \
      -e "s|__CA_PORT__|${CA_PORT}|g" \
      -e "s|__CA_NAME__|${CA_NAME}|g" \
      -e "s|__CA_ADMIN_PW__|${admin_pw}|g" \
      -e "s|__CA_CN__|${CA_CN}|g" \
      -e "s|__CA_ORG__|${CA_ORG}|g" \
      -e "s|__CA_CONTAINER__|${CA_CONTAINER}|g" \
      -e "s|__AFFILIATION__|${CA_AFFILIATION}|g" \
      -e "s|__CERT_EXPIRY__|${CERT_EXPIRY}|g" \
      "${NETWORK_DIR}/config/fabric-ca-server-config.yaml.tmpl" > "${config}"
  )
  log "Rendered ${CA_NAME} server config"
}

wait_for_ca() {
  ca_settings "$1"
  local i probe_home
  # fabric-ca's TLS certificate carries the same subject as its signing CA, which
  # OpenSSL (curl) misreads as self-signed. Probe with fabric-ca-client (Go TLS),
  # the same stack every Fabric component uses, so the chain is actually verified.
  probe_home="$(mktemp -d)"
  for i in $(seq 1 60); do
    if [[ -s "${CA_TLS_CERT}" ]] && FABRIC_CA_CLIENT_HOME="${probe_home}" fabric-ca-client getcainfo \
        -u "https://localhost:${CA_PORT}" --caname "${CA_NAME}" --tls.certfiles "${CA_TLS_CERT}" >/dev/null 2>&1; then
      rm -rf "${probe_home}"
      return 0
    fi
    sleep 1
  done
  rm -rf "${probe_home}"
  docker logs --tail 30 "${CA_CONTAINER}" >&2 || true
  fatal "${CA_NAME} did not become ready on localhost:${CA_PORT}"
}

start_cas() {
  step "Starting certificate authorities"
  prepare_ca_home geu
  prepare_ca_home orderer
  compose up -d ca_geu ca_orderer
  wait_for_ca geu
  wait_for_ca orderer
  success "CAs ready (ca-geu:7054, ca-orderer:9054)"
}

enroll_ca_admin() {
  local signcert="${CA_ADMIN_HOME}/msp/signcerts/cert.pem"
  if [[ -s "${signcert}" ]]; then
    return 0
  fi
  local admin_pw
  admin_pw="$(secret "ca-${CA_KEY}-admin.pw")"
  rm -rf "${CA_ADMIN_HOME}"
  mkdir -p "${CA_ADMIN_HOME}"
  chmod 700 "${CA_ADMIN_HOME}"
  run_ca_client enroll -u "https://admin:${admin_pw}@localhost:${CA_PORT}"
}

# NodeOUs let policies distinguish admin/peer/orderer/client by certificate OU.
write_nodeou_config() {
  local msp_dir="$1"
  mkdir -p "${msp_dir}"
  cat > "${msp_dir}/config.yaml" <<EOF
NodeOUs:
  Enable: true
  ClientOUIdentifier:
    Certificate: cacerts/${CA_CACERT_FILE}
    OrganizationalUnitIdentifier: client
  PeerOUIdentifier:
    Certificate: cacerts/${CA_CACERT_FILE}
    OrganizationalUnitIdentifier: peer
  AdminOUIdentifier:
    Certificate: cacerts/${CA_CACERT_FILE}
    OrganizationalUnitIdentifier: admin
  OrdererOUIdentifier:
    Certificate: cacerts/${CA_CACERT_FILE}
    OrganizationalUnitIdentifier: orderer
EOF
}

# register_identity <name> <type> [attrs]
# Idempotent: an existing identity gets its secret reset to the stored one.
register_identity() {
  local name="$1" type="$2" attrs="${3:-}" pw
  pw="$(secret "${CA_KEY}/${name}.secret")"
  if FABRIC_CA_CLIENT_HOME="${CA_ADMIN_HOME}" fabric-ca-client identity list --id "${name}" \
      --caname "${CA_NAME}" --tls.certfiles "${CA_TLS_CERT}" >/dev/null 2>&1; then
    if [[ -n "${attrs}" ]]; then
      run_ca_client identity modify "${name}" --secret "${pw}" --attrs "${attrs}"
    else
      run_ca_client identity modify "${name}" --secret "${pw}"
    fi
    log "Identity ${name} already registered with ${CA_NAME} (secret re-synced)"
    return 0
  fi
  if [[ -n "${attrs}" ]]; then
    run_ca_client register --id.name "${name}" --id.secret "${pw}" --id.type "${type}" --id.attrs "${attrs}"
  else
    run_ca_client register --id.name "${name}" --id.secret "${pw}" --id.type "${type}"
  fi
  log "Registered ${type} identity ${name} with ${CA_NAME}"
}

# enroll_msp <name> <msp-dir> [csr-host]
enroll_msp() {
  local name="$1" msp_dir="$2" host="${3:-}" pw
  pw="$(secret "${CA_KEY}/${name}.secret")"
  rm -rf "${msp_dir}"
  mkdir -p "$(dirname "${msp_dir}")"
  if [[ -n "${host}" ]]; then
    run_ca_client enroll -u "https://${name}:${pw}@localhost:${CA_PORT}" -M "${msp_dir}" --csr.hosts "${host}"
  else
    run_ca_client enroll -u "https://${name}:${pw}@localhost:${CA_PORT}" -M "${msp_dir}"
  fi
  write_nodeou_config "${msp_dir}"
  # Keep private keys private.
  chmod 700 "${msp_dir}/keystore"
  chmod 600 "${msp_dir}"/keystore/*
}

# enroll_tls <name> <tls-dir> <host>: server+client TLS cert with SANs host,localhost
enroll_tls() {
  local name="$1" tls_dir="$2" host="$3" pw
  pw="$(secret "${CA_KEY}/${name}.secret")"
  rm -rf "${tls_dir}"
  mkdir -p "$(dirname "${tls_dir}")"
  run_ca_client enroll -u "https://${name}:${pw}@localhost:${CA_PORT}" -M "${tls_dir}" \
    --enrollment.profile tls --csr.hosts "${host}" --csr.hosts localhost

  local files
  files=( "${tls_dir}"/keystore/* )
  (( ${#files[@]} == 1 )) || fatal "Expected exactly one TLS key in ${tls_dir}/keystore"
  cp "${tls_dir}"/tlscacerts/* "${tls_dir}/ca.crt"
  cp "${tls_dir}"/signcerts/* "${tls_dir}/server.crt"
  cp "${files[0]}" "${tls_dir}/server.key"
  chmod 600 "${tls_dir}/server.key" "${files[0]}"
}

# Public org MSP (cacerts, tlscacerts, NodeOUs) used in the channel config.
write_org_msp() {
  local org_dir="$1" domain="$2"
  mkdir -p "${org_dir}/msp/cacerts" "${org_dir}/msp/tlscacerts" "${org_dir}/tlsca" "${org_dir}/ca"
  cp "${CA_TLS_CERT}" "${org_dir}/msp/cacerts/${CA_CACERT_FILE}"
  cp "${CA_TLS_CERT}" "${org_dir}/msp/tlscacerts/ca.crt"
  cp "${CA_TLS_CERT}" "${org_dir}/tlsca/tlsca.${domain}-cert.pem"
  cp "${CA_TLS_CERT}" "${org_dir}/ca/ca.${domain}-cert.pem"
  write_nodeou_config "${org_dir}/msp"
}

create_peer_org() {
  ca_settings geu
  local marker="${PEER_ORG_DIR}/.complete"
  if [[ -f "${marker}" ]]; then
    log "GraphicEra crypto material already present - skipping enrollment"
    return 0
  fi
  step "Enrolling GraphicEra (${PEER_MSP}) identities"
  enroll_ca_admin
  write_org_msp "${PEER_ORG_DIR}" "${PEER_DOMAIN}"

  local peer host
  for peer in "${PEERS[@]}"; do
    host="${peer}.${PEER_DOMAIN}"
    register_identity "${peer}" peer
    enroll_msp "${peer}" "${PEER_ORG_DIR}/peers/${host}/msp" "${host}"
    enroll_tls "${peer}" "${PEER_ORG_DIR}/peers/${host}/tls" "${host}"
    success "Enrolled ${host}"
  done

  register_identity "${APP_IDENTITY_NAME}" client "safedocs.role=issuer:ecert"
  enroll_msp "${APP_IDENTITY_NAME}" "${PEER_ORG_DIR}/users/${APP_IDENTITY_NAME}@${PEER_DOMAIN}/msp"
  success "Enrolled application identity ${APP_IDENTITY_NAME} (safedocs.role=issuer)"

  register_identity geuadmin admin
  enroll_msp geuadmin "${PEER_ORG_DIR}/users/Admin@${PEER_DOMAIN}/msp"
  success "Enrolled org admin Admin@${PEER_DOMAIN}"

  touch "${marker}"
}

create_orderer_org() {
  ca_settings orderer
  local marker="${ORDERER_ORG_DIR}/.complete"
  if [[ -f "${marker}" ]]; then
    log "Orderer crypto material already present - skipping enrollment"
    return 0
  fi
  step "Enrolling ordering service (${ORDERER_MSP}) identities"
  enroll_ca_admin
  write_org_msp "${ORDERER_ORG_DIR}" "${ORDERER_DOMAIN}"

  local orderer host
  for orderer in "${ORDERERS[@]}"; do
    host="${orderer}.${ORDERER_DOMAIN}"
    register_identity "${orderer}" orderer
    enroll_msp "${orderer}" "${ORDERER_ORG_DIR}/orderers/${host}/msp" "${host}"
    enroll_tls "${orderer}" "${ORDERER_ORG_DIR}/orderers/${host}/tls" "${host}"
    success "Enrolled ${host}"
  done

  register_identity ordereradmin admin
  enroll_msp ordereradmin "${ORDERER_ORG_DIR}/users/Admin@${ORDERER_DOMAIN}/msp"
  success "Enrolled orderer admin Admin@${ORDERER_DOMAIN}"

  touch "${marker}"
}

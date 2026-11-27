#!/usr/bin/env bash
# Prepare a fresh Ubuntu 24.04/26.04 LTS EC2 instance for SafeDocs.
#   sudo ./deploy/scripts/ec2-bootstrap.sh
#   sudo SWAP_GB=2 INSTALL_AWSCLI=0 ./deploy/scripts/ec2-bootstrap.sh   # small instances
# Installs Docker Engine + Compose v2, jq, AWS CLI (optional); hardens Docker logging;
# sets up a host firewall, automatic security updates, fail2ban and swap. Safe to re-run.
set -euo pipefail

[[ ${EUID} -eq 0 ]] || { echo "Run with sudo." >&2; exit 1; }
TARGET_USER="${SUDO_USER:-ubuntu}"
. /etc/os-release
[[ "${ID}" == "ubuntu" ]] || echo "Warning: tested on Ubuntu 24.04; this is ${PRETTY_NAME}." >&2

export DEBIAN_FRONTEND=noninteractive
echo "==> System packages"
apt-get update -y
apt-get upgrade -y
apt-get install -y ca-certificates curl gnupg jq git unzip openssl ufw fail2ban unattended-upgrades

echo "==> Docker Engine (official repository)"
if ! command -v docker >/dev/null 2>&1; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -y
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
mkdir -p /etc/docker
cat > /etc/docker/daemon.json <<'JSON'
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "50m", "max-file": "5" },
  "live-restore": true,
  "userland-proxy": false,
  "no-new-privileges": true
}
JSON
systemctl enable --now docker
systemctl restart docker
usermod -aG docker "${TARGET_USER}"

echo "==> AWS CLI v2 (for S3 backups)"
if [[ "${INSTALL_AWSCLI:-1}" != "1" ]]; then
  echo "    skipped (INSTALL_AWSCLI=0)"
elif ! command -v aws >/dev/null 2>&1; then
  arch="$(uname -m)"
  tmp="$(mktemp -d)"
  curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-${arch}.zip" -o "${tmp}/awscliv2.zip"
  unzip -q "${tmp}/awscliv2.zip" -d "${tmp}"
  "${tmp}/aws/install"
  rm -rf "${tmp}"
fi

SWAP_GB="${SWAP_GB:-4}"
echo "==> Swap (${SWAP_GB} GB) for small instances"
free_gb=$(( $(df --output=avail -k / | tail -1) / 1024 / 1024 ))
if (( free_gb < SWAP_GB + 4 )); then
  echo "    skipped: only ${free_gb} GB free on / (need ${SWAP_GB} GB + 4 GB headroom). Grow the disk and re-run."
elif ! swapon --show | grep -q . && [[ ! -f /swapfile ]]; then
  fallocate -l "${SWAP_GB}G" /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
  sysctl -w vm.swappiness=10
  echo 'vm.swappiness=10' > /etc/sysctl.d/99-safedocs.conf
fi

echo "==> Host firewall (the EC2 security group remains the primary control)"
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable

echo "==> Automatic security updates and SSH brute-force protection"
dpkg-reconfigure -f noninteractive unattended-upgrades
systemctl enable --now fail2ban

echo
echo "Done. Log out and back in so '${TARGET_USER}' can use docker without sudo."
echo "Next: follow docs/DEPLOYMENT.md from step 3 (blockchain network)."

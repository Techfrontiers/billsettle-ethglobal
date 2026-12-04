#!/usr/bin/env bash
# BillSettle Day 2 setup — run ONCE on the NexNodo box as root:
#   sudo bash /opt/billsettle-ethglobal/scripts/setup-day2.sh
#
# Creates the separate OS users, the .secrets directory, the shared HMAC
# secret (once — never regenerated while services run), fixes the operator
# key file's ownership so the signer user can read it, and installs +
# starts the three systemd units (signer + two seller agents).
#
# The operator key VALUE is never printed, logged, or touched: this script
# only fixes its ownership/permissions if the file already exists. If the
# key file is not there yet, it prints a reminder and the signer runs in
# live mode with /sign refusing KEY_NOT_AVAILABLE until the key is placed.

set -euo pipefail
REPO=/opt/billsettle-ethglobal
SECRETS=$REPO/.secrets
KEY_FILE=$SECRETS/hedera-operator-key
HMAC_FILE=$SECRETS/hmac-secret

echo "== users =="
id -u billsettle-signer >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin billsettle-signer
id -u billsettle-seller >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin billsettle-seller
# The repo is group-restricted (root:nogroup, 2770): the service users
# need to be in that group to read the code + node_modules. The key file
# itself stays 600 and signer-only — group membership does not open it.
usermod -aG nogroup billsettle-signer
usermod -aG nogroup billsettle-seller
echo "users: billsettle-signer, billsettle-seller (both in nogroup)"

echo "== .secrets dir =="
mkdir -p "$SECRETS"
chown billsettle-signer:billsettle-signer "$SECRETS"
chmod 700 "$SECRETS"

echo "== HMAC secret =="
if [ -f "$HMAC_FILE" ]; then
  echo "hmac-secret already exists — keeping it (services already use it)"
else
  openssl rand -hex 32 > "$HMAC_FILE"
  echo "generated $HMAC_FILE"
fi
chown billsettle-signer:billsettle-signer "$HMAC_FILE"
chmod 600 "$HMAC_FILE"

echo "== operator key file =="
if [ -f "$KEY_FILE" ]; then
  # Ownership/permissions only — the value is never read or printed.
  chown billsettle-signer:billsettle-signer "$KEY_FILE"
  chmod 600 "$KEY_FILE"
  echo "key file present: ownership set to billsettle-signer, mode 600 (value untouched)"
else
  echo "key file NOT present yet: place it by hand at $KEY_FILE (mode 600, owner billsettle-signer)"
  echo "until then the signer answers /health but /sign refuses KEY_NOT_AVAILABLE"
fi

echo "== systemd units =="
cp "$REPO/deploy/systemd/billsettle-signer.service" /etc/systemd/system/
cp "$REPO/deploy/systemd/billsettle-seller-datahub.service" /etc/systemd/system/
cp "$REPO/deploy/systemd/billsettle-seller-quickdata.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now billsettle-signer billsettle-seller-datahub billsettle-seller-quickdata
sleep 2

echo "== health =="
for url in http://127.0.0.1:28081/health http://127.0.0.1:28082/health http://127.0.0.1:28083/health; do
  echo "-- $url"
  curl -sf "$url" | head -c 300; echo
done
echo "setup-day2 done"

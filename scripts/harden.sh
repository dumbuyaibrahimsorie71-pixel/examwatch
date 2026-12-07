#!/usr/bin/env bash
# One-time server hardening for a fresh Ubuntu VPS.
# Run as root: bash harden.sh <new-username>
# Before running, copy your public key to the new user, and test a second SSH session
# before you close the first one.
set -euo pipefail
NEWUSER="${1:?Usage: bash harden.sh <new-username>}"

# 1. Update the system
apt update && apt -y upgrade

# 2. Create a normal user with sudo rights
id "$NEWUSER" &>/dev/null || adduser --disabled-password --gecos "" "$NEWUSER"
usermod -aG sudo "$NEWUSER"
mkdir -p /home/$NEWUSER/.ssh
cp -n /root/.ssh/authorized_keys /home/$NEWUSER/.ssh/authorized_keys || true
chown -R "$NEWUSER":"$NEWUSER" /home/$NEWUSER/.ssh
chmod 700 /home/$NEWUSER/.ssh && chmod 600 /home/$NEWUSER/.ssh/authorized_keys

# 3. SSH: keys only, no root login
sed -i 's/^#\?PermitRootLogin.*/PermitRootLogin no/' /etc/ssh/sshd_config
sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
sshd -t && systemctl restart ssh

# 4. Firewall: allow only SSH, HTTP and HTTPS
apt -y install ufw
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

# 5. Fail2ban: ban IPs that keep failing SSH logins
apt -y install fail2ban
systemctl enable --now fail2ban

# 6. Automatic security updates
apt -y install unattended-upgrades

echo "Done. Test: ssh $NEWUSER@<server-ip>, then check 'sudo ufw status' and 'sudo fail2ban-client status sshd'."

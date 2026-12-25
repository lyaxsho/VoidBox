#!/usr/bin/env bash
# On the server, as root. Can be run again: it keeps the key it made.
#   install.sh <git@github.com:owner/private-repo.git> <backup-public.pem> <.env of the API> [image]
# Nothing is copied and nothing runs daily yet: it prints the next steps.
set -euo pipefail
umask 077
[ $# -ge 3 ] || { sed -n '2,4p' "$0"; exit 1; }
here=$(cd "$(dirname "$0")" && pwd) to=/var/lib/voidbox-backup
[[ $1 == git@github.com:*/*.git ]] || { echo "The repository must look like git@github.com:owner/name.git"; exit 1; }
if grep -q 'PRIVATE KEY' "$2"; then echo "That is the private key. Take it off this server, and give backup-public.pem."; exit 1; fi
grep -q 'BEGIN PUBLIC KEY' "$2" || { echo "$2 is not the public key."; exit 1; }
[ -f "$3" ] || { echo "$3 is not there."; exit 1; }

mkdir -p "$to"
install -m 700 "$here/run.sh" "$to/run.sh"
install -m 600 "$here/compose.yml" "$to/compose.yml"
install -m 644 "$2" "$to/public.pem"
echo "$1" > "$to/remote"
printf 'APP_IMAGE=%s\nAPP_ENV=%s\n' "${4:-deploy-api:latest}" "$(realpath "$3")" > "$to/.env"
# From GitHub's own page "GitHub's SSH key fingerprints".
echo 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl' > "$to/known_hosts"
[ -f "$to/deploy_key" ] || ssh-keygen -q -t ed25519 -N '' -C voidbox-backup -f "$to/deploy_key"
install -m 644 "$here/voidbox-backup.service" "$here/voidbox-backup.timer" /etc/systemd/system/
systemctl daemon-reload

echo "Add this line to the private repository: Settings, Deploy keys, Add deploy key, with \"Allow write access\"."
echo "It is not a secret:"
cat "$to/deploy_key.pub"
echo "First copy:   systemctl start voidbox-backup.service; journalctl -u voidbox-backup -n 20 --no-pager"
echo "Then daily:   systemctl enable --now voidbox-backup.timer"

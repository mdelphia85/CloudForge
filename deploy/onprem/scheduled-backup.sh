#!/usr/bin/env bash
# Run from the CloudForge Compose project directory.
set -euo pipefail
umask 077
: "${CLOUDFORGE_BACKUP_DIR:?Set the protected backup directory}"
: "${CLOUDFORGE_BACKUP_MAX_AGE_DAYS:?Set the approved retention age}"
: "${CLOUDFORGE_BACKUP_KEEP_AT_LEAST:?Set the approved minimum recovery points}"

attempts=${CLOUDFORGE_BACKUP_ATTEMPTS:-3}
retry_seconds=${CLOUDFORGE_BACKUP_RETRY_SECONDS:-30}
age_days=$CLOUDFORGE_BACKUP_MAX_AGE_DAYS
keep=$CLOUDFORGE_BACKUP_KEEP_AT_LEAST
apply=${CLOUDFORGE_BACKUP_RETENTION_APPLY:-false}
[[ "$attempts" =~ ^[1-5]$ && "$retry_seconds" =~ ^[0-9]{1,3}$ &&
   "$age_days" =~ ^[1-9][0-9]{0,4}$ && "$keep" =~ ^[1-9][0-9]{0,4}$ &&
   "$age_days" -le 36500 && ( "$apply" = true || "$apply" = false ) ]] || {
  echo "Invalid scheduled backup policy." >&2
  exit 2
}

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
mkdir -p -- "$CLOUDFORGE_BACKUP_DIR"
test ! -L "$CLOUDFORGE_BACKUP_DIR" || { echo "A regular backup directory is required." >&2; exit 2; }
lock_path="$CLOUDFORGE_BACKUP_DIR/.cloudforge-scheduler.lock"
test ! -L "$lock_path" || { echo "A regular scheduler lock is required." >&2; exit 2; }
exec 9>>"$lock_path"
if ! flock --nonblock 9; then
  echo "A CloudForge scheduled backup already holds the lock."
  exit 0
fi

notify() {
  if [[ -n "${CLOUDFORGE_BACKUP_ALERT_URL:-}" ]]; then
    python3 "$script_dir/backup-health-notify.py" "$1" || echo "Backup alert relay delivery failed." >&2
  fi
}

for ((attempt=1; attempt<=attempts; attempt++)); do
  if bash "$script_dir/backup-encrypted.sh"; then
    retention=("$script_dir/prune-encrypted-backups.py" "$CLOUDFORGE_BACKUP_DIR"
      --max-age-days "$age_days" --keep-at-least "$keep")
    if [[ "$apply" = true ]]; then retention+=(--apply); fi
    if python3 "${retention[@]}"; then
      notify healthy
      exit 0
    fi
    notify failed
    exit 1
  fi
  if ((attempt < attempts)); then
    echo "Encrypted backup attempt failed. Retrying." >&2
    sleep "$retry_seconds"
  fi
done
notify failed
echo "Encrypted backup exhausted its configured attempts." >&2
exit 1

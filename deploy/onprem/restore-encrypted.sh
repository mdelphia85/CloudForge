#!/usr/bin/env bash
# Restore to a NEW, explicitly named recovery database. Never overwrite production.
set -euo pipefail
umask 077
if [[ $# -ne 3 ]]; then
  echo "Usage: restore-encrypted.sh <archive.pgdump.age> <cloudforge_restore_name> <age-private-identity-file>" >&2
  exit 2
fi
archive="$1"
target="$2"
identity="$3"
if [[ ! "$target" =~ ^cloudforge_restore_[a-z0-9_]{2,40}$ ]]; then
  echo "The restore destination must be a new cloudforge_restore_* database." >&2
  exit 2
fi
test -r "$archive" || { echo "Encrypted backup is not readable." >&2; exit 2; }
test -r "$identity" || { echo "Offline recovery identity is not readable." >&2; exit 2; }
command -v age >/dev/null || { echo "age CLI is required." >&2; exit 2; }
command -v docker >/dev/null || { echo "Docker Compose is required." >&2; exit 2; }

# Older archives remain recoverable using age's authenticated encryption.
# New archives carry a ciphertext checksum for an early transfer check.
if [[ -e "${archive}.sha256" ]]; then
  expected="$(< "${archive}.sha256")"
  actual="$(sha256sum < "$archive")"
  if [[ ! "$expected" =~ ^[0-9a-f]{64}$ || "$expected" != "${actual%% *}" ]]; then
    echo "Encrypted backup checksum mismatch." >&2
    exit 1
  fi
fi

# Authenticate the whole ciphertext before allocating a recovery database.
# This also protects old archives that predate checksum sidecars.
if ! age -d -i "$identity" "$archive" > /dev/null; then
  echo "Encrypted backup authentication failed." >&2
  exit 1
fi

# createdb refuses an existing database: no accidental production data loss.
docker compose exec -T postgres sh -ec '
  export PGPASSWORD="$(cat /run/secrets/postgres_admin_password)"
  exec createdb -U cloudforge_admin "$1"
' sh "$target"

# Decrypt only in memory and stream to PostgreSQL; pipefail rejects age/restore errors.
age -d -i "$identity" "$archive" | docker compose exec -T postgres sh -ec '
  export PGPASSWORD="$(cat /run/secrets/postgres_admin_password)"
  exec pg_restore -U cloudforge_admin -d "$1" --no-owner --no-acl --single-transaction --exit-on-error
' sh "$target"

migrations="$(docker compose exec -T postgres sh -ec '
  export PGPASSWORD="$(cat /run/secrets/postgres_admin_password)"
  exec psql -U cloudforge_admin -d "$1" -qAtv ON_ERROR_STOP=1
' sh "$target" <<'SQL'
BEGIN;
-- A snapshot can predate logout, revocation or use of a one-time token.
-- Preserve account and audit records while retiring restored bearer credentials.
DELETE FROM public.sessions;
DO $recovery$
BEGIN
  IF to_regclass('public.organization_invitations') IS NOT NULL THEN
    UPDATE public.organization_invitations SET revoked_at=clock_timestamp()
      WHERE accepted_at IS NULL AND revoked_at IS NULL;
  END IF;
  IF to_regclass('public.auth_password_recovery') IS NOT NULL THEN
    UPDATE public.auth_password_recovery SET consumed_at=clock_timestamp()
      WHERE consumed_at IS NULL;
    UPDATE public.auth_recovery_recipients SET local_approval_expires_at=NULL
      WHERE local_approval_expires_at IS NOT NULL;
  END IF;
END;
$recovery$;
SELECT count(*) FROM public.schema_migrations;
COMMIT;
SQL
)"
test "${migrations}" -gt 0 || { echo "Recovered schema migrations missing." >&2; exit 1; }
echo "CloudForge restore completed in isolated database: $target"
echo "Restored sessions, pending invitations, and password recovery credentials were invalidated."
echo "Verify new logins, access grants, engineer program hashes, organization records, stock and audit before declaring recovery."

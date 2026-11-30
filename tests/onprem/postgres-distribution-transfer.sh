#!/usr/bin/env bash
set -euo pipefail

# Run only against the disposable stack seeded by the preceding CI step.
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
debian_image=postgres:18@sha256:64c8b0d31e4ab6ea665e8426ea406a94bf52de3c05b3a4a8bf713704eefa9328
debian="cloudforge-pg-transfer-${GITHUB_RUN_ID:?}-${GITHUB_RUN_ATTEMPT:?}"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
docker run -d --network none --name "$debian" \
  -e POSTGRES_USER=cloudforge_admin -e POSTGRES_DB=cloudforge -e POSTGRES_HOST_AUTH_METHOD=trust \
  "$debian_image"
trap 'docker rm -fv "$debian" >/dev/null; rm -rf -- "$scratch"' EXIT

alpine() {
  docker compose exec -T postgres sh -ec '
    export PGPASSWORD="$(cat /run/secrets/postgres_admin_password)"
    exec "$@"
  ' sh "$@"
}

for attempt in $(seq 1 30); do
  if docker exec "$debian" pg_isready -h /var/run/postgresql -U cloudforge_admin -d cloudforge >/dev/null &&
     docker exec "$debian" sh -c 'test "$(cat /proc/1/comm)" = postgres'; then
    break
  fi
  sleep 2
done

assertions="SELECT current_setting('server_version_num')::int / 10000,
  current_setting('server_encoding'),
  (SELECT count(*) FROM schema_migrations),
  (SELECT count(*) FROM organization_memberships WHERE role = 'admin'),
  (SELECT count(*) FROM inventory_items WHERE sku = 'RESTORE-BOLT'),
  (SELECT count(*) FROM engineering_revisions WHERE sha256 = encode(sha256(file_data),'hex')
    AND byte_size = octet_length(file_data)),
  (SELECT count(*) FROM pg_extension),
  (SELECT count(*) FROM audit_events),
  (SELECT count(*) FROM pg_constraint WHERE connamespace='public'::regnamespace AND convalidated),
  (SELECT string_agg(label, ',' ORDER BY label COLLATE \"C\") FROM (VALUES ('a'), ('Z'), ('e'), ('é')) AS corpus(label)),
  (SELECT relforcerowsecurity FROM pg_class WHERE oid = 'audit_events'::regclass);"
expected=$(alpine psql -XAt -v ON_ERROR_STOP=1 -U cloudforge_admin -d cloudforge -c "$assertions")
[[ "$expected" == 18\|UTF8\|*\|1\|1\|1\|*\|t ]]
[[ "$expected" == *"|Z,a,e,é|t" ]]
alpine pg_dump -U cloudforge_admin -d cloudforge -Fc --no-owner --no-acl > "$scratch/alpine.dump"
docker exec -i "$debian" pg_restore -U cloudforge_admin -d cloudforge \
  --no-owner --no-acl --single-transaction --exit-on-error < "$scratch/alpine.dump"
actual=$(docker exec "$debian" psql -XAt -v ON_ERROR_STOP=1 -U cloudforge_admin -d cloudforge -c "$assertions")
test "$actual" = "$expected"

docker exec "$debian" pg_dump -U cloudforge_admin -d cloudforge -Fc --no-owner --no-acl > "$scratch/debian.dump"
alpine createdb -U cloudforge_admin cloudforge_restore_debian_ci
alpine pg_restore -U cloudforge_admin -d cloudforge_restore_debian_ci \
  --no-owner --no-acl --single-transaction --exit-on-error < "$scratch/debian.dump"
actual=$(alpine psql -XAt -v ON_ERROR_STOP=1 -U cloudforge_admin -d cloudforge_restore_debian_ci -c "$assertions")
test "$actual" = "$expected"
echo "PostgreSQL 18 logical transfer Alpine to Debian to Alpine preserved the fixture: $actual"

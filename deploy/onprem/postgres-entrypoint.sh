#!/bin/sh
set -eu

case "${1:-}" in
  -*) set -- postgres "$@" ;;
esac

if [ "${1:-}" = postgres ] && [ -s "$PGDATA/PG_VERSION" ] &&
   [ ! -f "$PGDATA/.cloudforge-alpine-storage" ]; then
  echo 'Existing data directory has no CloudForge Alpine storage marker. Use a logical restore into a fresh volume.' >&2
  exit 1
fi

exec /usr/local/bin/docker-entrypoint.sh "$@"

#!/usr/bin/env bash
set -euo pipefail
test "${GITHUB_ACTIONS:-}" = true
test "${RUNNER_ENVIRONMENT:-}" = github-hosted
image=$(docker image inspect --format '{{.Id}}' cloudforge-clamav:1.5.5-alpine3.24)
scratch=$(mktemp -d)
scanner="cloudforge-signature-recovery-${GITHUB_RUN_ID:?}"
trap 'docker rm -f "$scanner" >/dev/null 2>&1 || true; rm -rf "$scratch"' EXIT

# Export only the packaged signed databases. FreshClam never runs.
mkdir "$scratch/source" "$scratch/probes"
chmod 755 "$scratch/probes"
docker run --rm --network none --pull never --entrypoint sh "$image" -ec '
  cd /var/lib/clamav
  for name in main daily bytecode; do
    if [ -f "$name.cvd" ]; then set -- "$@" "$name.cvd"
    else test -f "$name.cld"; set -- "$@" "$name.cld"; fi
  done
  tar -cf - "$@"
' | tar -xf - -C "$scratch/source"

python - "$scratch" <<'PY'
from pathlib import Path
import hashlib, json, sys, zipfile
root = Path(sys.argv[1])
files = sorted((root / "source").iterdir())
for archive_name, invalid in (("good.zip", False), ("invalid-cvd.zip", True)):
    with zipfile.ZipFile(root / archive_name, "w") as archive:
        manifest = {}
        for path in files:
            data = b"not a signature database" if invalid and path.stem == "daily" else path.read_bytes()
            archive.writestr(path.name, data)
            manifest[path.name] = hashlib.sha256(data).hexdigest()
        archive.writestr("manifest.json", json.dumps(manifest))
PY
digest() { sha256sum "$1" | cut -d ' ' -f 1; }
install() {
  python deploy/onprem/import-clamav-signatures.py "$1" "$2" "$scratch/managed" "$image" --max-age-days 30
}
start() {
  docker run -d --name "$scanner" --network none --pull never \
    --mount "type=bind,src=$scratch/managed/current,dst=/var/lib/clamav,readonly" \
    --mount "type=bind,src=$scratch/probes,dst=/probes,readonly" \
    --entrypoint clamd "$image" --foreground --fail-if-cvd-older-than=30 >/dev/null
  for _ in $(seq 1 120); do
    if docker exec "$scanner" clamdscan --ping 1 >/dev/null 2>&1; then return; fi
    sleep 1
  done
  docker logs "$scanner"
  return 1
}
scan() {
  docker exec "$scanner" clamdscan /probes/clean.txt | grep -F '/probes/clean.txt: OK'
  local status=0 output
  output=$(docker exec "$scanner" clamdscan /probes/eicar.txt) || status=$?
  test "$status" -eq 1
  grep -E 'Eicar.*FOUND' <<<"$output"
}

# An invalid initial archive cannot create a mountable database.
if install "$scratch/invalid-cvd.zip" "$(digest "$scratch/invalid-cvd.zip")"; then exit 1; fi
test ! -e "$scratch/managed/current"
if docker run --rm --network none --pull never \
  --mount "type=bind,src=$scratch/managed/current,dst=/var/lib/clamav,readonly" \
  --entrypoint true "$image"; then
  echo "Scanner bind mount accepted a missing validated database" >&2
  exit 1
fi
install "$scratch/good.zip" "$(digest "$scratch/good.zip")"
active=$(readlink "$scratch/managed/current")
printf 'clean offline fixture\n' > "$scratch/probes/clean.txt"
printf '%s' 'X5O!P%@AP[4\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*' > "$scratch/probes/eicar.txt"
start
before=$(docker exec "$scanner" clamdscan --version)
printf 'Loaded scanner before rejected update: %s\n' "$before"
scan
cp "$scratch/good.zip" "$scratch/truncated.zip"
truncate -s -1 "$scratch/truncated.zip"
if install "$scratch/truncated.zip" "$(digest "$scratch/good.zip")"; then exit 1; fi
if install "$scratch/invalid-cvd.zip" "$(digest "$scratch/invalid-cvd.zip")"; then exit 1; fi
test "$(readlink "$scratch/managed/current")" = "$active"
docker rm -f "$scanner" >/dev/null
start
after=$(docker exec "$scanner" clamdscan --version)
test "$before" = "$after"
printf 'Recovered scanner after restart: %s\n' "$after"
scan

#!/bin/sh
# Verify signed Alpine packages using the base image's trusted keys.
set -eu
directory=$(mktemp -d)
trap 'rm -rf "$directory"' EXIT
architecture=$(apk --print-arch)
case "$architecture" in
  x86_64) busybox_version=1.37.0-r34 ;;
  *) busybox_version=1.37.0-r32 ;;
esac
pins="libcrypto3=3.5.10-r0 libssl3=3.5.10-r0 busybox=$busybox_version busybox-binsh=$busybox_version ssl_client=$busybox_version"
for pin in $pins; do
  package=${pin%%=*}
  version=${pin#*=}
  archive="$directory/$package-$version.apk"
  repository_path="/alpine/v3.24/main/$architecture/$package-$version.apk"
  if ! wget -q "https://dl-cdn.alpinelinux.org$repository_path" -O "$archive"; then
    printf 'Retrying pinned Alpine package %s on the alternate Alpine mirror.\n' "$pin" >&2
    if ! wget -q "https://dl-2.alpinelinux.org$repository_path" -O "$archive"; then
      printf 'Unable to fetch pinned Alpine package %s for %s.\n' "$pin" "$architecture" >&2
      exit 1
    fi
  fi
  set -- "$@" "$archive"
done
apk add --no-cache "$@"
for pin in $pins; do
  apk info -e "$pin"
done

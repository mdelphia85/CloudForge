#!/bin/sh
# Verify signed Alpine packages using the base image's trusted keys.
set -eu
directory=$(mktemp -d)
trap 'rm -rf "$directory"' EXIT
architecture=$(apk --print-arch)
repository="https://dl-cdn.alpinelinux.org/alpine/v3.24/main/$architecture"
pins='libcrypto3=3.5.10-r0 libssl3=3.5.10-r0 busybox=1.37.0-r32 busybox-binsh=1.37.0-r32 ssl_client=1.37.0-r32'
for pin in $pins; do
  package=${pin%%=*}
  version=${pin#*=}
  archive="$directory/$package-$version.apk"
  wget -q "$repository/$package-$version.apk" -O "$archive"
  set -- "$@" "$archive"
done
apk add --no-cache "$@"
for pin in $pins; do
  apk info -e "$pin"
done

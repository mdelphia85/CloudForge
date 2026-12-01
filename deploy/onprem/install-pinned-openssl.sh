#!/bin/sh
# Shared by the application runner and PostgreSQL images. Package verification
# uses the Alpine keys already present in the pinned base image.
set -eu
directory=$(mktemp -d)
trap 'rm -rf "$directory"' EXIT
architecture=$(apk --print-arch)
repository="https://dl-cdn.alpinelinux.org/alpine/v3.24/main/$architecture"
version=3.5.9-r2
for package in libcrypto3 libssl3; do
  wget -q "$repository/$package-$version.apk" -O "$directory/$package.apk"
done
apk add --no-cache "$@" "$directory/libcrypto3.apk" "$directory/libssl3.apk"
apk info -e "libcrypto3=$version"
apk info -e "libssl3=$version"

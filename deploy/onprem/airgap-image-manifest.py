#!/usr/bin/env python3
"""Create or verify the manifest for CloudForge's preloaded Docker images."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile


APPLICATION = "cloudforge-onprem:local"
TAGS = frozenset((
    APPLICATION,
    "cloudforge-postgres:18.7-alpine3.24",
    "cloudforge-clamav:1.5.5-alpine3.24",
))
COMMIT = re.compile(r"[0-9a-f]{40}")
DIGEST = re.compile(r"[0-9a-f]{64}")
VERSION = re.compile(r"[0-9]+\.[0-9]+\.[0-9]+(?:[-+][A-Za-z0-9.-]+)?")
CONFIG = re.compile(r"(?:blobs/sha256/)?([0-9a-f]{64})(?:\.json)?")
MAX_METADATA_BYTES = 1024 * 1024


def archive_json(archive, name):
    member = archive.getmember(name)
    if not member.isfile() or member.size > MAX_METADATA_BYTES:
        raise ValueError(f"Invalid image archive metadata: {name}")
    with archive.extractfile(member) as entry:
        data = entry.read()
    return json.loads(data), hashlib.sha256(data).hexdigest()


def describe_images(path, commit, version):
    images = {}
    with tarfile.open(path, mode="r:") as archive:
        manifest, _ = archive_json(archive, "manifest.json")
        if not isinstance(manifest, list):
            raise ValueError("Invalid Docker archive image list.")
        for image in manifest:
            if not isinstance(image, dict):
                raise ValueError("Invalid image entry.")
            tags = image.get("RepoTags")
            if tags is None or tags == []:
                continue
            if not isinstance(tags, list) or len(tags) != 1 or not isinstance(tags[0], str):
                raise ValueError("Each tagged image must have exactly one CloudForge release tag.")
            tag = tags[0]
            if tag not in TAGS or tag in images:
                raise ValueError("Unexpected or repeated CloudForge image tag.")
            config_name = image.get("Config", "")
            match = CONFIG.fullmatch(config_name) if isinstance(config_name, str) else None
            if not match:
                raise ValueError("Invalid image configuration path.")
            config, config_digest = archive_json(archive, config_name)
            if config_digest != match.group(1) or not isinstance(config, dict):
                raise ValueError("Image configuration did not match its digest.")
            if tag == APPLICATION:
                image_settings = config.get("config")
                labels = image_settings.get("Labels") if isinstance(image_settings, dict) else None
                if not isinstance(labels, dict) or labels.get("org.opencontainers.image.revision") != commit \
                        or labels.get("org.opencontainers.image.version") != version:
                    raise ValueError("CloudForge image source or package version label mismatch.")
            platform = f"{config.get('os')}/{config.get('architecture')}"
            images[tag] = {"configDigest": f"sha256:{config_digest}", "platform": platform}
    if images.keys() != TAGS:
        raise ValueError("Expected the application, PostgreSQL and ClamAV images.")
    return images


def describe_archive(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return {
        "bytes": path.stat().st_size,
        "sha256": digest.hexdigest(),
    }


def write_manifest(archive, destination, commit, version, platform):
    if not COMMIT.fullmatch(commit) or not VERSION.fullmatch(version):
        raise ValueError("Provide a full Git commit and application package version.")
    images = describe_images(archive, commit, version)
    if any(image["platform"] != platform for image in images.values()):
        raise ValueError("All images must match the requested deployment platform.")
    data = {
        "schema": 1,
        "commit": commit,
        "applicationVersion": version,
        "archive": describe_archive(archive),
        "images": images,
    }
    encoded = (json.dumps(data, sort_keys=True, indent=2) + "\n").encode()
    with destination.open("xb") as output:
        output.write(encoded)
    return hashlib.sha256(encoded).hexdigest()


def verify_signature(data, signature, public_key):
    # OpenSSL's one-shot Ed25519 operation needs a seekable input file.
    with tempfile.NamedTemporaryFile(prefix="cloudforge-manifest-") as checked_manifest:
        checked_manifest.write(data)
        checked_manifest.flush()
        result = subprocess.run([
            "openssl", "pkeyutl", "-verify", "-rawin", "-pubin", "-inkey", str(public_key),
            "-sigfile", str(signature), "-in", checked_manifest.name,
        ], capture_output=True, timeout=15)
    if result.returncode != 0:
        raise ValueError("Release manifest signature verification failed.")


def verify_manifest(archive, destination, expected_digest, commit, platform, signature=None, public_key=None):
    if destination.stat().st_size > MAX_METADATA_BYTES or not DIGEST.fullmatch(expected_digest):
        raise ValueError("Provide the approved manifest SHA-256 digest.")
    data = destination.read_bytes()
    if hashlib.sha256(data).hexdigest() != expected_digest:
        raise ValueError("Release manifest checksum mismatch.")
    if (signature is None) != (public_key is None):
        raise ValueError("Provide both a detached signature and a trusted release public key.")
    if signature is not None:
        verify_signature(data, signature, public_key)
    manifest = json.loads(data)
    if not isinstance(manifest, dict) or manifest.get("schema") != 1 or manifest.get("commit") != commit:
        raise ValueError("Release manifest schema or source commit mismatch.")
    version = str(manifest.get("applicationVersion", ""))
    if not VERSION.fullmatch(version):
        raise ValueError("Invalid application package version in manifest.")
    if manifest.get("archive") != describe_archive(archive):
        raise ValueError("Image archive length or checksum mismatch.")
    images = describe_images(archive, commit, version)
    if manifest.get("images") != images or any(image["platform"] != platform for image in images.values()):
        raise ValueError("Image configuration digests or deployment platform did not match.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    create = commands.add_parser("create")
    verify = commands.add_parser("verify")
    for command in (create, verify):
        command.add_argument("archive", type=Path)
        command.add_argument("manifest", type=Path)
        command.add_argument("--commit", required=True)
        command.add_argument("--platform", default="linux/amd64")
    create.add_argument("--version", required=True)
    verify.add_argument("--manifest-sha256", required=True)
    verify.add_argument("--signature", type=Path)
    verify.add_argument("--release-public-key", type=Path)
    args = parser.parse_args()
    try:
        if args.command == "create":
            print(write_manifest(args.archive, args.manifest, args.commit, args.version, args.platform))
        else:
            verify_manifest(args.archive, args.manifest, args.manifest_sha256, args.commit, args.platform,
                            args.signature, args.release_public_key)
            print("CloudForge image archive, exact commit and platform verified.")
    except (OSError, ValueError, KeyError, tarfile.TarError, subprocess.TimeoutExpired) as error:
        print(f"CloudForge image verification failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

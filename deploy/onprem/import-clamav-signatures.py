#!/usr/bin/env python3
"""Import approved offline ClamAV signatures into a managed directory."""

import argparse
import fcntl
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tempfile
import zipfile

DATABASES = ("main", "daily", "bytecode")
MAX_ARCHIVE_BYTES = 512 * 1024 * 1024
MAX_MANIFEST_BYTES = 4096


class RejectedArchive(ValueError):
    """A safe, operator-facing archive rejection reason."""


def verify_files(archive, destination):
    entries = archive.infolist()
    names = {entry.filename for entry in entries}
    if len(entries) != 4 or len(names) != 4 or "manifest.json" not in names:
        raise RejectedArchive("archive must contain a manifest and three signature files")
    for database in DATABASES:
        if len(names.intersection({database + ".cvd", database + ".cld"})) != 1:
            raise RejectedArchive("unexpected or missing signature file")
    for entry in entries:
        kind = stat.S_IFMT(entry.external_attr >> 16)
        if entry.is_dir() or kind not in (0, stat.S_IFREG):
            raise RejectedArchive("archive entries must be regular files")
        if entry.compress_type != zipfile.ZIP_STORED or entry.flag_bits & 1:
            raise RejectedArchive("archive must use unencrypted stored entries")
        limit = MAX_MANIFEST_BYTES if entry.filename == "manifest.json" else MAX_ARCHIVE_BYTES
        if not 0 < entry.file_size <= limit:
            raise RejectedArchive("invalid archive entry size")

    def unique_pairs(pairs):
        result = dict(pairs)
        if len(result) != len(pairs):
            raise RejectedArchive("duplicate manifest entry")
        return result

    manifest = json.loads(archive.read("manifest.json"), object_pairs_hook=unique_pairs)
    if not isinstance(manifest, dict) or set(manifest) != names - {"manifest.json"}:
        raise RejectedArchive("manifest contents do not match archive")
    for name, expected in manifest.items():
        if not isinstance(expected, str) or not re.fullmatch(r"[a-f0-9]{64}", expected):
            raise RejectedArchive("invalid manifest digest")
        path = destination / name
        with archive.open(name) as source, path.open("xb") as target:
            shutil.copyfileobj(source, target)
            target.flush()
            os.fsync(target.fileno())
        with path.open("rb") as source:
            if not hmac.compare_digest(hashlib.file_digest(source, "sha256").hexdigest(), expected):
                raise RejectedArchive("signature file digest mismatch")


def sync_directory(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def install(archive_path, expected_digest, root, validate):
    if not re.fullmatch(r"[a-f0-9]{64}", expected_digest):
        raise RejectedArchive("expected SHA-256 must be a trusted lowercase hexadecimal digest")
    root = root.resolve()
    root.mkdir(parents=True, exist_ok=True)
    with (root / ".update.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        with tempfile.TemporaryDirectory(prefix=".transfer-", dir=root) as temporary:
            scratch = Path(temporary)
            stored = scratch / "transfer.zip"
            with archive_path.open("rb") as original, stored.open("xb") as snapshot:
                # Hash and unpack a private copy so removable media cannot change after verification.
                remaining = MAX_ARCHIVE_BYTES
                while block := original.read(1024 * 1024):
                    remaining -= len(block)
                    if remaining < 0:
                        raise RejectedArchive("archive exceeds size limit")
                    snapshot.write(block)
            with stored.open("rb") as snapshot:
                if not hmac.compare_digest(hashlib.file_digest(snapshot, "sha256").hexdigest(), expected_digest):
                    raise RejectedArchive("archive digest mismatch")
                snapshot.seek(0)
                release = Path(tempfile.mkdtemp(prefix="database-", dir=scratch))
                with zipfile.ZipFile(snapshot) as archive:
                    verify_files(archive, release)
            release.chmod(0o755)
            version = validate(release)
            sync_directory(release)
            active_release = root / release.name
            release.rename(active_release)
            sync_directory(root)
            pointer = scratch / "current"
            pointer.symlink_to(active_release.name, target_is_directory=True)
            pointer.replace(root / "current")
            sync_directory(root)
            return version


def validate_with_clamav(directory, image, max_age_days):
    if not re.fullmatch(r"(?:sha256:[a-f0-9]{64}|[a-zA-Z0-9./:_-]+@sha256:[a-f0-9]{64})", image):
        raise RejectedArchive("scanner image must use a preloaded immutable digest or image ID")
    with tempfile.TemporaryDirectory() as probe:
        sample = Path(probe) / "clean.txt"
        sample.write_text("CloudForge offline scanner validation fixture.\n")
        base = ["docker", "run", "--rm", "--network", "none", "--pull", "never",
                "--mount", f"type=bind,src={directory},dst=/signatures,readonly"]
        versions = {}
        for database in sorted(directory.iterdir()):
            info = subprocess.run([*base, "--entrypoint", "sigtool", image,
                                   "--info", "/signatures/" + database.name],
                                  check=True, capture_output=True, text=True, timeout=120)
            if not re.search(r"^Verification OK\.?\s*$", info.stdout, re.MULTILINE):
                raise RejectedArchive("vendor signature verification failed")
            version = re.search(r"^Version:\s*(\d+)\s*$", info.stdout, re.MULTILINE)
            if not version:
                raise RejectedArchive("vendor signature version unavailable")
            versions[database.stem] = int(version[1])
        result = subprocess.run([*base, "--mount", f"type=bind,src={sample},dst=/probe,readonly",
                                 "--entrypoint", "clamscan", image, "--database=/signatures",
                                 f"--fail-if-cvd-older-than={max_age_days}", "/probe"],
                                check=True, capture_output=True, text=True, timeout=120)
        if not re.search(r"^/probe: OK\s*$", result.stdout, re.MULTILINE):
            raise RejectedArchive("scanner did not confirm clean file scan")
        return {"versions": versions, "clean_scan": "passed"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("sha256", help="digest received through the approved independent channel")
    parser.add_argument("directory", type=Path)
    parser.add_argument("scanner_image", help="preloaded scanner image digest or image ID")
    parser.add_argument("--max-age-days", required=True, type=int,
                        help="same maximum signature age as the offline scanner")
    args = parser.parse_args()
    if args.max_age_days < 1:
        parser.error("--max-age-days must be positive")
    try:
        result = install(args.archive, args.sha256, args.directory,
                         lambda path: validate_with_clamav(path, args.scanner_image, args.max_age_days))
    except KeyboardInterrupt:
        print(json.dumps({"event": "signature_import_interrupted"}))
        return 130
    except (OSError, ValueError, RuntimeError, zipfile.BadZipFile, subprocess.SubprocessError) as error:
        reason = str(error) if isinstance(error, RejectedArchive) else type(error).__name__
        print(json.dumps({"event": "signature_import_failed", "reason": reason}))
        return 1
    print(json.dumps({"event": "signature_import_committed", "archive_sha256": args.sha256,
                      "validation": result}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

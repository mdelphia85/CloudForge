#!/usr/bin/env python3
"""Apply an explicit retention policy to CloudForge encrypted backup pairs."""

import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import stat

ARCHIVE = re.compile(r"cloudforge-(\d{8}T\d{6}Z)-\d+\.pgdump\.age")


def open_regular(directory_fd, name):
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory_fd)
    if not stat.S_ISREG(os.fstat(fd).st_mode):
        os.close(fd)
        raise ValueError("Not a regular file.")
    return os.fdopen(fd, "rb")


def verified_pair(directory_fd, name):
    try:
        with open_regular(directory_fd, name + ".sha256") as checksum:
            expected = checksum.read(66)
        if not re.fullmatch(rb"[0-9a-f]{64}\n?", expected):
            return False
        with open_regular(directory_fd, name) as archive:
            if not archive.peek(32).startswith(b"age-encryption.org/v1\n"):
                return False
            return hashlib.file_digest(archive, "sha256").hexdigest().encode() == expected.strip()
    except (OSError, ValueError):
        return False


def prune(directory, max_age_days, keep_at_least, apply, now):
    fd = os.open(directory, os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        candidates = []
        for name in os.listdir(fd):
            match = ARCHIVE.fullmatch(name)
            if not match:
                continue
            try:
                timestamp = datetime.strptime(match[1], "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
            except ValueError:
                continue
            if timestamp <= now and verified_pair(fd, name):
                candidates.append((timestamp, name))
        candidates.sort(reverse=True)
        cutoff = now - timedelta(days=max_age_days)
        expired = [name for timestamp, name in candidates[keep_at_least:] if timestamp < cutoff]
        if apply:
            for name in expired:
                os.unlink(name, dir_fd=fd)
                os.unlink(name + ".sha256", dir_fd=fd)
        return {"verified_pairs": len(candidates), "expired": expired, "applied": apply}
    finally:
        os.close(fd)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--max-age-days", type=int, required=True)
    parser.add_argument("--keep-at-least", type=int, required=True)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    if not 1 <= args.max_age_days <= 36500 or args.keep_at_least < 1:
        parser.error("Use 1 to 36500 days and preserve at least one archive.")
    result = prune(args.directory, args.max_age_days, args.keep_at_least, args.apply, datetime.now(timezone.utc))
    print(json.dumps(result))


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Report backup health transitions from the locked host scheduler."""

import argparse
import json
import os
from pathlib import Path
import re
import socket
import tempfile
import time
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import uuid4


class RefuseRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def save_state(path, state):
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as stream:
        temporary = Path(stream.name)
        try:
            json.dump(state, stream)
            stream.flush()
            os.fsync(stream.fileno())
            os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)


def deliver_event(opener, url, key, event):
    request = Request(url, data=json.dumps(event).encode(), method="POST", headers={
        "Content-Type": "application/json", "Authorization": "Bearer " + key,
        "Idempotency-Key": event["id"],
    })
    for attempt in range(2):
        try:
            with opener.open(request, timeout=5) as response:
                if not 200 <= response.status < 300:
                    raise ValueError("Alert relay did not accept the event.")
            return
        except (URLError, TimeoutError, socket.timeout):
            if attempt == 0:
                time.sleep(1)
    raise RuntimeError("Alert retry limit reached.")


def backup_event(identifier, status):
    return {"id": identifier, "category": "backup", "state": status,
            "severity": "critical" if status == "failed" else "info"}


def notify(status):
    url = os.environ["CLOUDFORGE_BACKUP_ALERT_URL"]
    endpoint = urlsplit(url)
    loopback_test = endpoint.hostname == "127.0.0.1" and os.environ.get("CLOUDFORGE_BACKUP_ALERT_TEST_LOOPBACK") == "true"
    if (not endpoint.hostname or (endpoint.scheme != "https" and not (loopback_test and endpoint.scheme == "http"))
            or endpoint.username or endpoint.password or endpoint.query or endpoint.fragment):
        raise ValueError("A trusted HTTPS alert relay is required.")
    with Path(os.environ["CLOUDFORGE_BACKUP_ALERT_KEY_FILE"]).open() as credential:
        key = credential.read(513).strip()
    if not 32 <= len(key) <= 512 or not re.fullmatch(r"[A-Za-z0-9._~-]+", key):
        raise ValueError("Invalid alert relay key.")

    path = Path(os.environ["CLOUDFORGE_BACKUP_DIR"]) / ".cloudforge-backup-health.json"
    if path.is_symlink():
        raise ValueError("Backup health state must be a regular file.")
    state = {"delivered": "healthy"}
    if path.exists():
        with path.open() as saved:
            state = json.loads(saved.read(4097))
        if not isinstance(state, dict) or state.get("delivered") not in ("healthy", "failed"):
            raise ValueError("Invalid backup health state.")
    pending = state.get("pending")
    if pending and (not isinstance(pending, dict) or not re.fullmatch(
            r"[a-f0-9-]{36}", str(pending.get("id", ""))) or pending.get("state") not in ("healthy", "failed")):
        raise ValueError("Invalid pending backup event.")
    opener = build_opener(RefuseRedirects())
    if pending:
        deliver_event(opener, url, key, backup_event(pending["id"], pending["state"]))
        state = {"delivered": pending["state"]}
        save_state(path, state)

    if status != state["delivered"]:
        event = backup_event(str(uuid4()), status)
        save_state(path, {**state, "pending": event})
        deliver_event(opener, url, key, event)
        save_state(path, {"delivered": status})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("state", choices=("healthy", "failed"))
    args = parser.parse_args()
    try:
        notify(args.state)
    except (KeyError, OSError, ValueError, RuntimeError):
        parser.exit(1, "Backup health alert could not be delivered.\n")


if __name__ == "__main__":
    main()

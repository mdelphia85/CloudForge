import fcntl
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import unittest

SCHEDULER = Path("deploy/onprem/scheduled-backup.sh").resolve()


class ScheduledBackupTest(unittest.TestCase):
    def test_retry_lock_retention_and_delivered_health_transitions(self):
        self.exercise_relay(1)

    def test_delivers_pending_failure_even_if_backup_recovers_before_the_relay(self):
        self.exercise_relay(2)

    def exercise_relay(self, rejected_attempts):
        events = []

        class Relay(BaseHTTPRequestHandler):
            def do_POST(self):
                item = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                events.append((item, self.headers["Idempotency-Key"], self.headers["Authorization"]))
                self.send_response(503 if len(events) <= rejected_attempts else 204)
                self.end_headers()

            def log_message(self, *_):
                pass

        with tempfile.TemporaryDirectory() as temp, ThreadingHTTPServer(("127.0.0.1", 0), Relay) as relay:
            thread = threading.Thread(target=relay.serve_forever, daemon=True)
            thread.start()
            try:
                base = Path(temp)
                backups = base / "backup"
                backups.mkdir()
                helpers = base / "helpers"
                helpers.mkdir()
                counter = base / "counter"
                key = base / "relay-key"
                key.write_text("isolated-test-relay-key-00000000000")
                fixtures = {
                    "docker": """#!/bin/sh
echo x >> "$FIXTURE_COUNTER"
test "$FIXTURE_BACKUP" != fail || exit 1
if test "$FIXTURE_BACKUP" = retry && test "$(wc -l < "$FIXTURE_COUNTER")" -eq 1; then exit 1; fi
printf '%s' 'synthetic dump for scheduler unit test'
""",
                    "age": "#!/bin/sh\nprintf 'age-encryption.org/v1\\n'\ncat\n",
                }
                for name, contents in fixtures.items():
                    path = helpers / name
                    path.write_text(contents)
                    path.chmod(0o700)
                env = {
                    **os.environ, "PATH": str(helpers) + os.pathsep + os.environ["PATH"],
                    "CLOUDFORGE_BACKUP_DIR": str(backups), "CLOUDFORGE_BACKUP_RECIPIENT": "age1" + "q" * 60,
                    "CLOUDFORGE_BACKUP_ATTEMPTS": "2", "CLOUDFORGE_BACKUP_RETRY_SECONDS": "0",
                    "CLOUDFORGE_BACKUP_MAX_AGE_DAYS": "30", "CLOUDFORGE_BACKUP_KEEP_AT_LEAST": "2",
                    "CLOUDFORGE_BACKUP_ALERT_URL": "http://127.0.0.1:" + str(relay.server_port),
                    "CLOUDFORGE_BACKUP_ALERT_TEST_LOOPBACK": "true",
                    "CLOUDFORGE_BACKUP_ALERT_KEY_FILE": str(key), "FIXTURE_COUNTER": str(counter),
                }

                def run(mode):
                    return subprocess.run(["bash", str(SCHEDULER)], env={**env, "FIXTURE_BACKUP": mode},
                                          text=True, capture_output=True, timeout=20, check=False)

                with (backups / ".cloudforge-scheduler.lock").open("w") as lock:
                    fcntl.flock(lock, fcntl.LOCK_EX)
                    self.assertIn("already holds the lock", run("fail").stdout)
                    self.assertFalse(counter.exists())
                initial = run("retry")
                self.assertEqual(initial.returncode, 0, initial.stderr)
                self.assertEqual(counter.read_text().count("\n"), 2)
                self.assertIn('"applied": false', initial.stdout)

                aged = backups / "cloudforge-20000101T000000Z-1.pgdump.age"
                aged.write_bytes(b"age-encryption.org/v1\nsynthetic aged backup")
                checksum = backups / (aged.name + ".sha256")
                checksum.write_text(hashlib.sha256(aged.read_bytes()).hexdigest() + "\n")
                unrelated = backups / "operator-notes.txt"
                unrelated.write_text("local fixture data")
                env["CLOUDFORGE_BACKUP_RETENTION_APPLY"] = "true"
                pruning = run("ok")
                self.assertEqual(pruning.returncode, 0, pruning.stderr)
                self.assertIn('"applied": true', pruning.stdout)
                self.assertFalse(aged.exists())
                self.assertFalse(checksum.exists())
                self.assertTrue(unrelated.exists())
                self.assertEqual(len(list(backups.glob("*.pgdump.age"))), 2)

                self.assertEqual(run("fail").returncode, 1)
                if rejected_attempts == 1:
                    self.assertEqual(run("fail").returncode, 1)
                self.assertEqual(len(events), 2)
                self.assertEqual(events[0], events[1])
                self.assertEqual(events[0][0]["severity"], "critical")
                self.assertTrue(events[0][2].startswith("Bearer "))
                self.assertFalse(list(backups.glob("*.partial")))

                self.assertEqual(run("ok").returncode, 0)
                self.assertEqual(run("ok").returncode, 0)
                expected_failures = rejected_attempts + 1
                self.assertEqual([event[0]["state"] for event in events], ["failed"] * expected_failures + ["healthy"])
                self.assertTrue(all(event == events[0] for event in events[:-1]))
                self.assertEqual(events[-1][0]["severity"], "info")
                self.assertNotEqual(events[0][1], events[-1][1])
            finally:
                relay.shutdown()
                thread.join()


if __name__ == "__main__":
    unittest.main()

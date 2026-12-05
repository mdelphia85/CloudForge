from datetime import datetime, timezone
import hashlib
from pathlib import Path
import runpy
import tempfile
import unittest

prune = runpy.run_path("deploy/onprem/prune-encrypted-backups.py")["prune"]
NOW = datetime(2026, 11, 30, tzinfo=timezone.utc)


class BackupRetentionTest(unittest.TestCase):
    def test_dry_run_keeps_required_points_and_removes_only_expired_pairs(self):
        with tempfile.TemporaryDirectory() as folder:
            directory = Path(folder)
            payload = b"age-encryption.org/v1\nsynthetic checksum fixture\n"

            def pair(day, pid, valid=True):
                name = f"cloudforge-202611{day:02}T000000Z-{pid}.pgdump.age"
                path = directory / name
                path.write_bytes(payload)
                checksum = hashlib.sha256(payload).hexdigest() if valid else "0" * 64
                (directory / (name + ".sha256")).write_text(checksum + "\n")
                return path

            oldest = pair(1, 1)
            protected = pair(2, 2)
            newest = pair(29, 3)
            corrupt = pair(28, 4, valid=False)
            unrelated = directory / "external.tar"
            unrelated.write_bytes(payload)
            incomplete = directory / "cloudforge-20261101T000000Z-8.pgdump.age.partial"
            incomplete.write_bytes(payload)
            link = directory / "cloudforge-20261101T000000Z-9.pgdump.age"
            link.symlink_to(unrelated)
            (directory / (link.name + ".sha256")).write_text(hashlib.sha256(payload).hexdigest() + "\n")

            self.assertEqual(prune(directory, 7, 2, False, NOW), {
                "verified_pairs": 3, "expired": [oldest.name], "applied": False,
            })
            self.assertTrue(oldest.exists())
            self.assertEqual(prune(directory, 7, 2, True, NOW)["expired"], [oldest.name])
            self.assertFalse(oldest.exists())
            self.assertFalse((directory / (oldest.name + ".sha256")).exists())
            for item in (protected, newest, corrupt, unrelated, incomplete, link):
                self.assertTrue(item.exists(), item.name)
            self.assertEqual(prune(directory, 7, 2, True, NOW)["expired"], [])


if __name__ == "__main__":
    unittest.main()

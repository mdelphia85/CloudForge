import hashlib
import importlib.util
import json
from pathlib import Path
import stat
import tempfile
import unittest
from unittest.mock import patch
import zipfile

SCRIPT = Path(__file__).resolve().parents[2] / "deploy/onprem/import-clamav-signatures.py"
spec = importlib.util.spec_from_file_location("import_signatures", SCRIPT)
importer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(importer)


class SignatureArchiveTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.base = Path(directory.name)
        self.archive = self.base / "transfer.zip"
        self.root = self.base / "managed"
        self.files = {name + ".cvd": name.encode() for name in importer.DATABASES}
        self.pack()
        importer.install(self.archive, self.digest(), self.root, self.validate)
        self.original = (self.root / "current").resolve()

    def digest(self):
        return hashlib.sha256(self.archive.read_bytes()).hexdigest()

    def pack(self, files=None, manifest=None):
        files = self.files if files is None else files
        if manifest is None:
            manifest = json.dumps({name: hashlib.sha256(data).hexdigest() for name, data in files.items()})
        with zipfile.ZipFile(self.archive, "w") as archive:
            for name, data in files.items():
                archive.writestr(name, data)
            archive.writestr("manifest.json", manifest)

    def validate(self, target):
        self.assertEqual({p.name: p.read_bytes() for p in target.iterdir()}, self.files)
        return "valid"

    def assert_preserved(self):
        self.assertEqual((self.root / "current").resolve(), self.original)
        self.validate(self.original)
        self.assertFalse(list(self.root.glob(".transfer-*")))

    def test_corrupt_transfer_rejected_before_unpacking(self):
        expected = self.digest()
        with self.archive.open("ab") as stream:
            stream.write(b"corruption")
        with self.assertRaisesRegex(ValueError, "archive digest mismatch"):
            importer.install(self.archive, expected, self.root, self.validate)
        self.assert_preserved()

    def test_archive_validation_failures(self):
        for kind, files, manifest, error in [
            ("missing", {"main.cvd": b"main"}, None, "must contain"),
            ("unexpected", {**self.files, "note.txt": b"note"}, None, "must contain"),
            ("unsafe", {"main.cvd": b"main", "daily.cvd": b"daily", "../bytecode.cvd": b"x"},
             None, "unexpected or missing"),
            ("bad manifest", self.files, "{}", "do not match"),
            ("duplicate manifest key", self.files, '{"main.cvd":"a","main.cvd":"b"}', "duplicate"),
            ("wrong hash", self.files, json.dumps(dict.fromkeys(self.files, "0" * 64)), "digest mismatch"),
        ]:
            with self.subTest(kind=kind):
                self.pack(files, manifest)
                with self.assertRaisesRegex(ValueError, error):
                    importer.install(self.archive, self.digest(), self.root, self.validate)
                self.assert_preserved()
        self.assertFalse((self.base / "escape").exists())

    def test_nonregular_entries_rejected(self):
        with zipfile.ZipFile(self.archive, "w") as archive:
            for name, data in self.files.items():
                entry = zipfile.ZipInfo(name)
                entry.create_system = 3
                entry.external_attr = (stat.S_IFLNK if name == "daily.cvd" else stat.S_IFREG) << 16
                archive.writestr(entry, data)
            archive.writestr("manifest.json", "{}")
        with self.assertRaisesRegex(ValueError, "regular files"):
            importer.install(self.archive, self.digest(), self.root, self.validate)
        self.assert_preserved()

    def test_scanner_rejection_and_interrupt_leave_current(self):
        for error in (ValueError("scanner refused"), KeyboardInterrupt()):
            with self.subTest(error=type(error).__name__):
                def interrupt(_path):
                    raise error
                with self.assertRaises(type(error)):
                    importer.install(self.archive, self.digest(), self.root, interrupt)
                self.assert_preserved()
        self.assertEqual(importer.install(self.archive, self.digest(), self.root, self.validate), "valid")
        self.assertNotEqual((self.root / "current").resolve(), self.original)
        self.assertTrue(self.original.is_dir())

    def test_interrupt_at_publication_keeps_last_known_good(self):
        with patch.object(Path, "replace", side_effect=KeyboardInterrupt):
            with self.assertRaises(KeyboardInterrupt):
                importer.install(self.archive, self.digest(), self.root, self.validate)
        self.assert_preserved()
        self.assertEqual(len(list(self.root.glob("database-*"))), 2)
        importer.install(self.archive, self.digest(), self.root, self.validate)
        self.assertNotEqual((self.root / "current").resolve(), self.original)
        self.validate((self.root / "current").resolve())

    def test_failed_initial_import_leaves_no_current(self):
        empty = self.base / "empty"
        with self.assertRaisesRegex(ValueError, "digest mismatch"):
            importer.install(self.archive, "0" * 64, empty, self.validate)
        self.assertFalse((empty / "current").exists())


if __name__ == "__main__":
    unittest.main()

import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("bundle", ROOT / "deploy/onprem/airgap-image-manifest.py")
bundle = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bundle)
COMMIT = "a" * 40


class AirgapImageManifestTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="cloudforge-image-manifest-test-")
        self.addCleanup(self.temp.cleanup)
        self.archive = Path(self.temp.name) / "images.tar"
        self.manifest = Path(self.temp.name) / "manifest.json"
        self.create_archive()

    def create_archive(self, tags=bundle.TAGS, architecture="amd64", damage=False, version="0.1.0"):
        with tarfile.open(self.archive, "w") as tar:
            def add(name, data):
                entry = tarfile.TarInfo(name)
                entry.size = len(data)
                tar.addfile(entry, io.BytesIO(data))

            images = []
            for tag in sorted(tags):
                config = json.dumps({
                    "os": "linux", "architecture": architecture, "test_tag": tag,
                    "config": {"Labels": {"org.opencontainers.image.revision": COMMIT,
                                          "org.opencontainers.image.version": version}},
                }).encode()
                config_name = "blobs/sha256/" + hashlib.sha256(config).hexdigest()
                add(config_name, config + b" " if damage else config)
                images.append({"RepoTags": [tag], "Config": config_name})
            add("manifest.json", json.dumps(images).encode())

    def write(self):
        return bundle.write_manifest(self.archive, self.manifest, COMMIT, "0.1.0", "linux/amd64")

    def verify(self, digest, commit=COMMIT, platform="linux/amd64"):
        return bundle.verify_manifest(self.archive, self.manifest, digest, commit, platform)

    def test_verifies_the_three_exact_compose_images_and_reproducible_manifest(self):
        digest = self.write()
        self.verify(digest)
        self.assertEqual(bundle.TAGS, {
            line.split("image:", 1)[1].strip() for line in (ROOT / "compose.yaml").read_text().splitlines()
            if line.lstrip().startswith("image:")
        })
        second = Path(self.temp.name) / "manifest-again.json"
        self.assertEqual(digest, bundle.write_manifest(self.archive, second, COMMIT, "0.1.0", "linux/amd64"))
        with self.assertRaises(FileExistsError):
            self.write()

    def test_rejects_archive_or_manifest_tampering(self):
        digest = self.write()
        with self.archive.open("ab") as stream:
            stream.write(b"changed")
        with self.assertRaisesRegex(ValueError, "archive length or checksum"):
            self.verify(digest)
        self.manifest.write_text("{}")
        with self.assertRaisesRegex(ValueError, "manifest checksum"):
            self.verify(digest)

    def test_rejects_missing_images_or_files(self):
        self.create_archive(tuple(bundle.TAGS)[:2])
        with self.assertRaisesRegex(ValueError, "application, PostgreSQL and ClamAV"):
            self.write()
        self.archive.unlink()
        with self.assertRaises(FileNotFoundError):
            self.write()

    def test_rejects_incompatible_commit_platform_and_damaged_configs(self):
        digest = self.write()
        with self.assertRaisesRegex(ValueError, "source commit"):
            self.verify(digest, commit="b" * 40)
        with self.assertRaisesRegex(ValueError, "deployment platform"):
            self.verify(digest, platform="linux/arm64")
        self.create_archive(damage=True)
        with self.assertRaisesRegex(ValueError, "configuration did not match"):
            self.write()

    def test_rejects_an_image_built_from_a_different_package(self):
        self.create_archive(version="0.0.9")
        with self.assertRaisesRegex(ValueError, "image source or package version"):
            self.write()


if __name__ == "__main__":
    unittest.main()

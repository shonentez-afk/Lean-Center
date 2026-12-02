"""Focused archive safety tests; actual LC9 runtime is exercised in Node CI."""
import hashlib
import importlib.util
import json
from pathlib import Path
import stat
import tempfile
import unittest
import warnings
import zipfile

spec = importlib.util.spec_from_file_location("archive_tool", Path(__file__).resolve().parents[1] / "tools/lc9_release_archive.py")
tool = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tool)
COMMIT = "a" * 40


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.source = self.root / "source"
        self.source.mkdir()
        entries = []
        for name in ("server/lc9-main.mjs", "server/lc9-package-verify.mjs", "package.json",
                     "release-lock.json", "tools/cloud-source.json", "node_modules/example/bin"):
            p = self.source / name
            p.parent.mkdir(parents=True, exist_ok=True)
            data = name.encode()
            p.write_bytes(data)
            mode = 0o755 if name.endswith("/bin") else 0o644
            p.chmod(mode)
            entries.append(dict(path=name, size=len(data), mode=mode, sha256=hashlib.sha256(data).hexdigest()))
        self.raw = json.dumps(dict(format=1, mode="LC9_NATIVE_QA", sourceCommit=COMMIT,
                                   platform="linux", arch="x64", node="v22.0.0",
                                   entry="server/lc9-main.mjs", files=entries)).encode()
        (self.source / tool.MANIFEST).write_bytes(self.raw)
        self.archive = self.root / "release.zip"
        self.hash = tool.pack(str(self.source), str(self.archive), COMMIT)

    def rejected(self, archive, name, sha=None, commit=COMMIT):
        dest = self.root / name
        with self.assertRaises((ValueError, zipfile.BadZipFile)):
            tool.install(str(archive), str(dest), commit, sha or hashlib.sha256(archive.read_bytes()).hexdigest())
        self.assertFalse(dest.exists())

    def rewrite(self, name, change):
        result = self.root / (name + ".zip")
        with zipfile.ZipFile(self.archive) as src, zipfile.ZipFile(result, "w") as dst:
            for info in src.infolist():
                value = src.read(info)
                changed = change(info, value)
                if changed is not None:
                    dst.writestr(*changed)
        return result

    def test_roundtrip_exclusive_and_identity(self):
        target = self.root / "installed"
        self.assertEqual(tool.install(str(self.archive), str(target), COMMIT, self.hash), 7)
        for p in self.source.rglob("*"):
            if p.is_file():
                q = target / p.relative_to(self.source)
                self.assertEqual(q.read_bytes(), p.read_bytes())
                self.assertEqual(stat.S_IMODE(q.stat().st_mode), stat.S_IMODE(p.stat().st_mode))
        with self.assertRaises(ValueError):
            tool.install(str(self.archive), str(target), COMMIT, self.hash)
        self.assertEqual((target / tool.MANIFEST).read_bytes(), self.raw)
        self.rejected(self.archive, "bad-hash", "0" * 64)
        self.rejected(self.archive, "wrong-commit", commit="b" * 40)

    def test_rehashed_malicious_archives(self):
        for name, filename in (("parent", "../escape"), ("absolute", "/tmp/escape"), ("backslash", "a\\b"),
                               ("symlink", "link"), ("extra", "extra"), ("data", "data/secret")):
            p = self.root / (name + ".zip")
            shutil_data = self.archive.read_bytes()
            p.write_bytes(shutil_data)
            with zipfile.ZipFile(p, "a") as zf:
                info = zipfile.ZipInfo(filename)
                info.create_system = 3
                info.external_attr = ((stat.S_IFLNK if name == "symlink" else stat.S_IFREG) | 0o644) << 16
                zf.writestr(info, b"outside")
            self.rejected(p, "out-" + name)
        self.assertFalse((self.root / "escape").exists())
        duplicate = self.root / "duplicate.zip"
        duplicate.write_bytes(self.archive.read_bytes())
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", UserWarning)
            with zipfile.ZipFile(duplicate, "a") as zf:
                info = zipfile.ZipInfo(tool.MANIFEST)
                info.create_system = 3
                info.external_attr = (stat.S_IFREG | 0o644) << 16
                zf.writestr(info, self.raw)
        self.rejected(duplicate, "out-duplicate")
        bad = self.rewrite("changed", lambda i, v: (i, b"x" * len(v) if i.filename == "package.json" else v))
        self.rejected(bad, "out-changed")
        missing = self.rewrite("missing", lambda i, v: None if i.filename == "package.json" else (i, v))
        self.rejected(missing, "out-missing")

    def test_symlink_parent_and_existing_target(self):
        real = self.root / "real"
        real.mkdir()
        alias = self.root / "alias"
        alias.symlink_to(real, target_is_directory=True)
        with self.assertRaises(ValueError):
            tool.install(str(self.archive), str(alias / "target"), COMMIT, self.hash)
        self.assertFalse((real / "target").exists())
        dest = self.root / "existing"
        dest.mkdir()
        (dest / "keep").write_text("unchanged")
        with self.assertRaises(ValueError):
            tool.install(str(self.archive), str(dest), COMMIT, self.hash)
        self.assertEqual((dest / "keep").read_text(), "unchanged")


if __name__ == "__main__":
    unittest.main()

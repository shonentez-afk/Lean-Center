#!/usr/bin/env python3
"""LC9 offline release archive. No network, activation or data operations.

Run this trusted helper separately from the package being inspected.
The expected SHA256 and commit must be obtained from a trusted source;
a checksum is not a digital signature.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import sys
import zipfile

MANIFEST = "lc9-server-manifest.json"
MAX_BYTES = 512 * 1024 * 1024
MAX_FILES = 20000
MAX_MANIFEST = 8 * 1024 * 1024
CHUNK = 1024 * 1024


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest_file(stream):
    h = hashlib.sha256()
    for chunk in iter(lambda: stream.read(CHUNK), b""):
        h.update(chunk)
    return h.hexdigest()


def safe_name(name):
    require(isinstance(name, str) and 0 < len(name) <= 1024
            and all(part not in ("", ".", "..") for part in name.split("/"))
            and "\\" not in name and ":" not in name
            and all(ord(ch) >= 32 and ord(ch) != 127 for ch in name),
            "Unsafe archive path")
    return name


def canonical(raw, new=False):
    p = Path(raw)
    require(p.is_absolute() and raw == str(p) and os.path.abspath(raw) == raw
            and p != p.parent, "Use a canonical absolute path")
    if new:
        require(p.parent.resolve(strict=True) == p.parent
                and p.parent.is_dir(), "Unsafe target parent")
        st = p.parent.stat()
        require(st.st_uid == os.getuid() and not (st.st_mode & 0o022),
                "Target parent must be owned and not group/world writable")
        require(not os.path.lexists(p), "Target already exists")
    else:
        require(p.resolve(strict=True) == p, "Symlink source refused")
    return p


def manifest_entries(raw, commit):
    require(len(raw) <= MAX_MANIFEST, "Manifest too large")
    obj = json.loads(raw)
    require(isinstance(obj, dict) and obj.get("format") == 1
            and obj.get("mode") == "LC9_NATIVE_QA"
            and obj.get("sourceCommit") == commit
            and obj.get("platform") == "linux" and obj.get("arch") == "x64"
            and isinstance(obj.get("node"), str) and obj["node"].startswith("v22.")
            and obj.get("entry") == "server/lc9-main.mjs"
            and isinstance(obj.get("files"), list), "Wrong release identity")
    entries = {}
    for item in obj["files"]:
        require(isinstance(item, dict), "Invalid manifest entry")
        name = safe_name(item.get("path"))
        size, mode, sha = item.get("size"), item.get("mode"), item.get("sha256")
        require(name != MANIFEST and name not in entries
                and type(size) is int and 0 <= size <= MAX_BYTES
                and type(mode) is int and 0 <= mode <= 0o777
                and isinstance(sha, str) and re.fullmatch(r"[a-f0-9]{64}", sha),
                "Invalid manifest entry")
        require(not name.split("/")[0] in
                {"data", "tests", "deploy", "docs", "dist", ".git", ".runtime"},
                "Excluded release content")
        entries[name] = (size, mode, sha)
    require(0 < len(entries) < MAX_FILES
            and sum(v[0] for v in entries.values()) + len(raw) <= MAX_BYTES,
            "Release exceeds limits")
    require({"server/lc9-main.mjs", "server/lc9-package-verify.mjs",
             "package.json", "release-lock.json", "tools/cloud-source.json"} <= entries.keys(),
            "Missing native runtime files")
    return entries


def inspect_archive(zf, commit):
    infos = {}
    total = 0
    for info in zf.infolist():
        name = safe_name(info.filename)
        require(name == info.orig_filename and name not in infos
                and info.create_system == 3 and stat.S_ISREG(info.external_attr >> 16)
                and not (info.external_attr >> 16 & 0o7000)
                and not (info.flag_bits & 1)
                and info.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED),
                "Unsupported or duplicate archive entry")
        total += info.file_size
        require(0 <= info.file_size <= MAX_BYTES and total <= MAX_BYTES
                and len(infos) < MAX_FILES, "Archive exceeds limits")
        infos[name] = info
    require(MANIFEST in infos and infos[MANIFEST].file_size <= MAX_MANIFEST,
            "Missing or oversized manifest")
    for name in infos:
        parent = Path(name).parent
        while str(parent) != ".":
            require(parent.as_posix() not in infos, "File/directory collision")
            parent = parent.parent
    raw = zf.read(infos[MANIFEST])
    entries = manifest_entries(raw, commit)
    require(set(infos) == set(entries) | {MANIFEST}, "Archive file set mismatch")
    for name, (size, mode, _) in entries.items():
        info = infos[name]
        require(info.file_size == size and (info.external_attr >> 16 & 0o777) == mode,
                "Archive size or mode mismatch")
    return infos, raw, entries


def pack(source, archive, commit):
    source, archive = canonical(source), canonical(archive, new=True)
    require(source.is_dir() and source not in archive.parents, "Archive must be outside runtime")
    marker = source / MANIFEST
    require(marker.is_file() and not marker.is_symlink()
            and marker.stat().st_size <= MAX_MANIFEST, "Invalid source manifest")
    raw = marker.read_bytes()
    entries = manifest_entries(raw, commit)
    actual = set()
    for root, dirs, names in os.walk(source, followlinks=False):
        for d in dirs:
            require(not (Path(root) / d).is_symlink(), "Symlink in runtime")
        for name in names:
            p = Path(root) / name
            require(stat.S_ISREG(p.lstat().st_mode), "Nonregular runtime file")
            actual.add(safe_name(p.relative_to(source).as_posix()))
    require(actual == set(entries) | {MANIFEST}, "Runtime file set mismatch")
    for name, (size, mode, sha) in entries.items():
        p = source / name
        require(p.stat().st_size == size and stat.S_IMODE(p.stat().st_mode) == mode,
                "Runtime size or mode mismatch")
        with p.open("rb") as stream:
            require(digest_file(stream) == sha, "Runtime hash mismatch")
    # Exclusive creation; never overwrite another archive.
    with archive.open("xb") as stream:
        try:
            with zipfile.ZipFile(stream, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
                for name in sorted(entries):
                    zf.write(source / name, name)
                zf.write(marker, MANIFEST)
            stream.flush()
            os.fsync(stream.fileno())
        except BaseException:
            archive.unlink()
            raise
    with archive.open("rb") as stream:
        return digest_file(stream)


def install(archive, target, commit, expected):
    archive, target = canonical(archive), canonical(target, new=True)
    require(stat.S_ISREG(archive.lstat().st_mode)
            and 0 < archive.stat().st_size <= MAX_BYTES, "Invalid archive file")
    with archive.open("rb") as stream:
        require(digest_file(stream) == expected, "Archive SHA256 mismatch")
        stream.seek(0)
        with zipfile.ZipFile(stream, "r") as zf:
            infos, raw, entries = inspect_archive(zf, commit)
            # Exclusive root, never overwrite a release. No external
            # extraction command, symlinks, permissions from untrusted
            # paths or activation. Write the manifest last. A hard crash
            # can leave an incomplete, unusable target; never reuse it.
            target.mkdir(mode=0o700)
            try:
                for name in sorted(entries):
                    size, mode, expected_file = entries[name]
                    p = target / name
                    p.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
                    h, received = hashlib.sha256(), 0
                    with zf.open(infos[name]) as src, p.open("xb") as dest:
                        for chunk in iter(lambda: src.read(CHUNK), b""):
                            received += len(chunk)
                            require(received <= size, "File exceeds declared size")
                            h.update(chunk)
                            dest.write(chunk)
                    require(received == size and h.hexdigest() == expected_file,
                            "Manifest file hash mismatch")
                    p.chmod(mode)
                with (target / MANIFEST).open("xb") as dest:
                    dest.write(raw)
                (target / MANIFEST).chmod(infos[MANIFEST].external_attr >> 16 & 0o777)
                # Re-read the same archive handle to detect modification
                # during extraction. The trusted parent must not be shared
                # with other writers; this is not a signature.
                stream.seek(0)
                require(digest_file(stream) == expected, "Archive changed during installation")
            except BaseException:
                shutil.rmtree(target)
                raise
    return len(entries) + 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("pack")
    p.add_argument("source")
    p.add_argument("archive")
    p.add_argument("--commit", required=True)
    i = sub.add_parser("install")
    i.add_argument("archive")
    i.add_argument("target")
    i.add_argument("--commit", required=True)
    i.add_argument("--sha256", required=True)
    args = parser.parse_args()
    require(sys.platform == "linux", "Linux required")
    require(re.fullmatch(r"[a-f0-9]{40}", args.commit), "Exact source commit required")
    if args.command == "pack":
        print(pack(args.source, args.archive, args.commit))
    else:
        require(re.fullmatch(r"[a-f0-9]{64}", args.sha256), "Trusted SHA256 required")
        print("LC9_ARCHIVE_INSTALLED", install(args.archive, args.target, args.commit, args.sha256))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, zipfile.BadZipFile, NotImplementedError, KeyError, TypeError) as error:
        print("LC9 archive refused: " + str(error), file=sys.stderr)
        sys.exit(1)

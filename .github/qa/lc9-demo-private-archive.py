#!/usr/bin/env python3
"""Package a STOPPED, validated synthetic LC9 v2 checkpoint locally only.
No network, no deploy, no overwrite, no execution of code in data."""
import argparse
import hashlib
import json
import os
import pathlib
import re
import stat
import subprocess
import tempfile
import zipfile

BASE = "a23778cf6f8888430289735d51ad513250d27b53"

def need(condition, reason):
    if not condition:
        raise ValueError(reason)

def sha(file):
    h = hashlib.sha256()
    with file.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()

def safe_tree(root):
    need(root.is_dir() and not root.is_symlink(), "Invalid checkpoint")
    files = []
    for p in sorted(root.rglob("*")):
        m = p.lstat().st_mode
        need(stat.S_ISREG(m) or stat.S_ISDIR(m), "Unexpected special file or link")
        need(p.name not in ("writer.lock",), "Stop the demo before packaging")
        if stat.S_ISREG(m):
            files.append((p, p.relative_to(root).as_posix()))
    return files

def write_archive(root, output):
    need(root.is_absolute() and root.resolve(strict=True) == root and re.fullmatch(r"lc9-demo-[A-Za-z0-9_-]+", root.name), "Use exact private synthetic root")
    need(output.is_absolute() and output.parent.resolve(strict=True) == output.parent and output.suffix == ".zip", "Use absolute new ZIP path")
    need(root not in output.parents and not output.exists(), "Use a separate new archive path")
    need(not (root / "data/writer.lock").exists(), "Stop the source demo")
    need((root.stat().st_mode & 0o077) == 0 and (output.parent.stat().st_mode & 0o077) == 0, "Use private directories (0700)")
    repo = pathlib.Path(__file__).resolve().parents[2]
    # The readback is the previously validated, independent count and
    # integrity gate. stdout contains only sanitized counts.
    subprocess.run(["node", str(repo / "tools/lc9-demo-readback.mjs"), str(root)], cwd=repo, check=True)
    report = json.loads((root / "INCOMPLETE.json").read_text(encoding="utf-8"))
    need(report["scenario"] == "LC9-DEMO-2026-v2" and report["seed"] == 20261202, "Wrong synthetic scenario")
    need(all(report.get(k) is True for k in ("generationComplete", "historyWritten", "roleReadbackComplete", "ownerCleanupComplete")), "Incomplete generation")
    checkpoint = root / "backup"
    files = safe_tree(checkpoint)
    need(report["checkpoint"]["reopened"] and sha(checkpoint / "secure.lc81") == report["checkpoint"]["sha256"], "Checkpoint failed verification")
    need(any(name == "initialized" for _, name in files) and any(name.startswith("documents/") for _, name in files), "Incomplete portable storage")
    passwords = root / "private-logins.json"
    need(stat.S_ISREG(passwords.lstat().st_mode) and not passwords.is_symlink() and (passwords.stat().st_mode & 0o077) == 0, "Credentials must be a private regular file")
    logins = json.loads(passwords.read_text(encoding="utf-8"))
    need(len(logins) == 110 and len({x["login"] for x in logins}) == 110 and all(re.fullmatch(r"demo\.[a-z0-9-]+", x["login"]) and isinstance(x["password"], str) and len(x["password"]) >= 20 for x in logins), "Unexpected account roster")
    qa = {}
    for key in ("approval", "materials"):
        p = root / (key + "-qa-result.json")
        if p.exists():
            need(stat.S_ISREG(p.lstat().st_mode) and not p.is_symlink(), "Invalid evidence file")
            v = json.loads(p.read_text(encoding="utf-8"))
            need(v.get("scenario") == report["scenario"] and v.get("day") == report["calendar"]["slice"], "Wrong evidence scenario")
            qa[key] = v.get("complete") is True
        else:
            qa[key] = False
    need(all(qa.values()), "Independent annual approval and materials acceptance is incomplete")
    manifest = {"status": "GENERATED_QA_CANDIDATE_MANUAL_ACCEPTANCE_OPEN", "technical_baseline": BASE, "scenario": report["scenario"], "slice": report["calendar"]["slice"], "counts": report["counts"], "checkpoint_sha256": report["checkpoint"]["sha256"], "qa": qa, "manual_acceptance": False}
    readme = """# Lean Center — приватная демонстрационная база v2\n\nТолько отдельный учебный контур. Архив содержит тестовые пароли. Не публиковать и не отправлять на общедоступный сервер. Никаких реальных данных.\n\n1. Распакуйте в новую закрытую папку. Сверьте SHA256SUMS.\n2. data/ — готовое автономное хранилище; backup/ — его исходная контрольная копия. Не подменяйте рабочую базу. Запускайте только совместимую автономную сборку Linux x64 (Node 22), с отдельным LC81_DATA_DIR и без LC81_INIT/LC9_FIRST_SETUP. Используйте защищённый локальный origin согласно инструкции установщика; не открывайте публичный порт.\n3. private-logins.json — 110 личных учебных аккаунтов и уникальных паролей. Перед любым общим доступом сменить пароли. bootstrap-head больше не имеет рабочих прав.\n4. Исторический срез 02.12.2026, Asia/Novokuznetsk. При запуске с реальными часами просрочки будут пересчитаны на фактическую дату.\n5. ACCEPTANCE.json — подтверждённая генерация и отдельные QA-проверки. Это кандидат, не эксплуатационно принятый релиз; ручная приёмка и отдельный технический администратор остаются открыты.\n"""
    # Use a private temporary file and atomic, no-overwrite publication.
    fd, tempname = tempfile.mkstemp(prefix=".lc9-private-", suffix=".zip", dir=output.parent)
    os.close(fd)
    temp = pathlib.Path(tempname)
    try:
        sums = {}
        def entry(z, name, data):
            info = zipfile.ZipInfo(name)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = (stat.S_IFREG | 0o600) << 16
            z.writestr(info, data)
            sums[name] = hashlib.sha256(data).hexdigest()
        with zipfile.ZipFile(temp, "w", allowZip64=True) as z:
            for src, name in files:
                data = src.read_bytes()
                for prefix in ("data/", "backup/"):
                    entry(z, prefix + name, data)
            entry(z, "private-logins.json", passwords.read_bytes())
            entry(z, "ACCEPTANCE.json", json.dumps(manifest, ensure_ascii=False, indent=2).encode())
            entry(z, "README_RU.md", readme.encode())
            for key in qa:
                entry(z, "qa/" + key + "-qa-result.json", (root / (key + "-qa-result.json")).read_bytes())
            entry(z, "SHA256SUMS", "".join(h + "  " + name + "\n" for name,h in sorted(sums.items())).encode())
        need(sha(checkpoint / "secure.lc81") == report["checkpoint"]["sha256"], "Checkpoint changed while archiving")
        with zipfile.ZipFile(temp) as z:
            need(z.testzip() is None and len(z.namelist()) == len(set(z.namelist())), "Invalid ZIP")
            for name, h in sums.items():
                need(hashlib.sha256(z.read(name)).hexdigest() == h, "ZIP verification failed")
            need(z.read("data/secure.lc81") == z.read("backup/secure.lc81"), "Copies differ")
        os.link(temp, output)
        print("LC95_PRIVATE_DEMO_ARCHIVE_OK", "files=" + str(len(sums)), "bytes=" + str(output.stat().st_size), "sha256=" + sha(output))
    finally:
        temp.unlink(missing_ok=True)

if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("demo", type=pathlib.Path)
    parser.add_argument("output", type=pathlib.Path)
    args = parser.parse_args()
    write_archive(args.demo, args.output)

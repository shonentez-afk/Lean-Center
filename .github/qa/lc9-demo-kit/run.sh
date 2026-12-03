#!/usr/bin/env bash
# Standalone private QA generator. Never alter an existing storage or runtime.
set -euo pipefail
umask 077
here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
if [ "$#" -ne 2 ] || { [ "$1" != check ] && [ "$1" != generate ]; }; then
  echo 'Usage: bash run.sh check|generate /absolute/new-private-workdir' >&2
  exit 2
fi
mode="$1"
work="$2"
[ "$(uname -s)" = Linux ] && [ "$(uname -m)" = x86_64 ]
node -e 'if(process.versions.node.split(".")[0]!=="22") process.exit(1)'
python3 - "$here" "$work" <<'PY'
import os,pathlib,stat,sys
kit=pathlib.Path(sys.argv[1])
p=pathlib.Path(sys.argv[2])
if not p.is_absolute() or p.parent.resolve(strict=True)!=p.parent or p.exists() or p.is_symlink() or str(p)!=sys.argv[2]:
    raise SystemExit("Use a NEW canonical absolute directory")
if p==kit or kit in p.parents or p in kit.parents:
    raise SystemExit("Keep workdir separate from kit")
st=p.parent.stat()
if st.st_uid!=os.getuid() or stat.S_IMODE(st.st_mode)&0o077:
    raise SystemExit("Parent directory must belong to you and be private (0700)")
PY
# Trusted distribution checksum must be obtained independently from the
# matching Actions result. The inner package is also pinned in this script.
(cd "$here" && sha256sum --strict --check SHA256SUMS)
echo '4f3a0466d7c3fe23a2edead3c19ebd68af300e9c802ab5a69a54c18739bab70f  '"$here/candidate.zip" | sha256sum --check
mkdir -m 700 -- "$work"
mkdir -m 700 -- "$work/package" "$work/qa"
python3 - "$here/candidate.zip" "$work/package" <<'PY'
import pathlib,sys,zipfile
src,dst=pathlib.Path(sys.argv[1]),pathlib.Path(sys.argv[2])
expected={"LC9_INSTALL_CANDIDATE_RU.md","LeanCenter-LC9-a23778cf6f8888430289735d51ad513250d27b53-linux-x64.zip","SHA256SUMS","lc9_release_archive.py"}
with zipfile.ZipFile(src) as z:
    if set(z.namelist())!=expected or len(z.namelist())!=len(expected):
        raise SystemExit("Unexpected candidate contents")
    for name in sorted(expected):
        (dst/name).write_bytes(z.read(name))
PY
(cd "$work/package" && sha256sum --strict --check SHA256SUMS)
python3 "$work/package/lc9_release_archive.py" install \
  "$work/package/LeanCenter-LC9-a23778cf6f8888430289735d51ad513250d27b53-linux-x64.zip" \
  "$work/runtime" --commit "a23778cf6f8888430289735d51ad513250d27b53" --sha256 f09518c783e03a2b43e4fd97efc8b27603405856658d490c53b037690a76d89f
cp -R -- "$here/harness/." "$work/qa/"
# Node resolves the actual installed modules, so the QA source stays OUTSIDE
# the verified runtime. The runtime manifest must never be patched.
for part in server src; do
  ln -s -- "$work/runtime/$part" "$work/qa/$part"
done
(
 cd "$work/runtime"
 node --input-type=module -e 'import {verifyLc9ServerPackage} from "./server/lc9-package-verify.mjs";const x=verifyLc9ServerPackage(process.cwd());if(x.sourceCommit!=="a23778cf6f8888430289735d51ad513250d27b53")process.exit(1);console.log("LC95_KIT_RUNTIME_SHA_OK",x.sourceCommit)'
)
cd "$work/qa"
for f in tools/lc9-demo-*.mjs .github/qa/lc9-demo-*.mjs; do node --check "$f"; done
# In check mode use the non-mutating plan/timeline tests. The verify test has
# a private temporary native HTTP fixture and deletes it itself.
node --test tests/lc9-demo-plan.test.mjs tests/lc9-demo-timeline.test.mjs tests/lc9-demo-verification.test.mjs tests/lc9-demo-matrix-materials.test.mjs
echo LC95_KIT_PREFLIGHT_OK
if [ "$mode" = check ]; then exit 0; fi
demo="$work/lc9-demo-2026-v3"
# Keep raw diagnostics and generated credentials private. Never publish them.
if ! node tools/lc9-demo-replay.mjs --new-demo "$demo" > "$work/replay-private.log" 2>&1; then
  echo 'Generation did not complete; private diagnostics retained. No accepted archive.' >&2
  exit 1
fi
node tools/lc9-demo-readback.mjs "$demo"
node .github/qa/lc9-demo-approval-queues.mjs "$demo" "$demo/approval-qa-result.json"
node .github/qa/lc9-demo-materials.mjs "$demo"
python3 .github/qa/lc9-demo-private-archive.py "$demo" "$work/LC9-DEMO-PRIVATE.zip"
(
 cd "$work/runtime"
 node --input-type=module -e 'import {verifyLc9ServerPackage} from "./server/lc9-package-verify.mjs";verifyLc9ServerPackage(process.cwd());console.log("LC95_KIT_RUNTIME_UNCHANGED")'
)
echo 'Private demo ZIP created. Keep it private; manual acceptance is still open.'

#!/usr/bin/env python3
"""Package a standalone binary in a platform wheel (docs/release.md).

usage: python3 tools/build_wheel.py <binary> <target> <package-version> <output-dir>
  pip and uv install <name>.data/scripts/kumu in the venv bin/ without a Python launcher.
  Include the repository LICENSE and the binary's adjacent THIRD_PARTY_LICENSES.md
  from licenses.ts --binary. Use its target SPDX expression for License-Expression.
  Print the resulting wheel path.
"""
import base64, hashlib, json, re, sys, zipfile
from pathlib import Path

# 測った値（Bun 1.4.5）。CI の tools/check_wheel.sh が毎回バイナリの実際の要求と比べる。Bun を上げてずれたら測り直す
TAGS = {
    "darwin-arm64": "macosx_13_0_arm64",
    "linux-x64": "manylinux_2_28_x86_64",
    "linux-arm64": "manylinux_2_28_aarch64",
}
PRE = {"alpha": "a", "beta": "b", "rc": "rc"}
# PyPI のページに出す説明。twine check --strict は、これがないと落ちる
DESCRIPTION = """# kumu

Compile declarative slide JSON into local SVG, WebP, HTML and Google Slides. The standalone binary runs on macOS arm64 and Linux x64 or arm64 without Node or Bun.

```sh
uvx kumu --version
pip install kumu
```

See the [usage guide](https://github.com/mats16/kumu).
"""
root = Path(__file__).resolve().parent.parent


def pep440(version: str) -> str:
    m = re.fullmatch(r"(\d+\.\d+\.\d+)(?:-(alpha|beta|rc)\.(\d+))?", version)
    if not m: sys.exit(f"版 {version} を PEP 440 に書き換えられない（x.y.z か x.y.z-alpha|beta|rc.N）")
    return m[1] + (PRE[m[2]] + m[3] if m[2] else "")


def build(binary: Path, target: str, version: str, out: Path) -> Path:
    if target not in TAGS: sys.exit(f"target {target} は {', '.join(TAGS)} のどれか")
    licenses = {"LICENSE": root / "LICENSE", "THIRD_PARTY_LICENSES.md": binary.parent / "THIRD_PARTY_LICENSES.md"}
    for p in [binary, *licenses.values()]:
        if not p.is_file(): sys.exit(f"{p} がない")
    v, tag = pep440(version), TAGS[target]
    info = f"kumu-{v}.dist-info"
    pkg = json.loads((root / "packages/cli/package.json").read_text())
    # 本体の MIT ではなく、wheel に入っているもの全部（Bun を含む）の式。licenses.ts が target ごとに書く（docs/licenses.md）
    expr = re.search(rf"^SPDX-License-Expression {re.escape(target)}: (.+)$", licenses["THIRD_PARTY_LICENSES.md"].read_text(), re.M)
    if not expr: sys.exit(f"{licenses['THIRD_PARTY_LICENSES.md']} に {target} の SPDX-License-Expression がない（licenses.ts の --binary 版か）")
    metadata = "\n".join([
        "Metadata-Version: 2.4", "Name: kumu", f"Version: {v}", f"Summary: {pkg['description']}",
        "Project-URL: Source, https://github.com/mats16/kumu",
        f"License-Expression: {expr[1]}", *(f"License-File: {n}" for n in licenses), "Description-Content-Type: text/markdown", "", DESCRIPTION,
    ])
    wheel = f"Wheel-Version: 1.0\nGenerator: kumu tools/build_wheel.py\nRoot-Is-Purelib: false\nTag: py3-none-{tag}\n"
    files = [
        (f"kumu-{v}.data/scripts/kumu", binary.read_bytes(), 0o755),
        *((f"{info}/licenses/{n}", p.read_bytes(), 0o644) for n, p in licenses.items()),
        (f"{info}/METADATA", metadata.encode(), 0o644),
        (f"{info}/WHEEL", wheel.encode(), 0o644),
    ]
    out.mkdir(parents=True, exist_ok=True)
    path = out / f"kumu-{v}-py3-none-{tag}.whl"
    record = []
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        def add(name: str, data: bytes, mode: int) -> None:
            zi = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))  # 同じ入力から同じ wheel にする
            zi.external_attr, zi.compress_type = (0o100000 | mode) << 16, zipfile.ZIP_DEFLATED
            z.writestr(zi, data)
        for name, data, mode in files:
            add(name, data, mode)
            digest = base64.urlsafe_b64encode(hashlib.sha256(data).digest()).rstrip(b"=").decode()
            record.append(f"{name},sha256={digest},{len(data)}")
        add(f"{info}/RECORD", "\n".join([*record, f"{info}/RECORD,,", ""]).encode(), 0o644)
    return path


if __name__ == "__main__":
    if len(sys.argv) != 5: sys.exit(__doc__)
    print(build(Path(sys.argv[1]), sys.argv[2], sys.argv[3], Path(sys.argv[4])))

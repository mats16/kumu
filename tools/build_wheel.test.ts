import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, join } from "node:path";

const notices = ["linux-x64", "linux-arm64", "darwin-arm64"].map((t) => `SPDX-License-Expression ${t}: MIT AND LGPL-2.1-or-later AND (MIT OR Apache-2.0)`).join("\n");

const script = join(import.meta.dir, "build_wheel.py");
const read = `import json, sys, zipfile
z = zipfile.ZipFile(sys.argv[1])
print(json.dumps({i.filename: [i.external_attr >> 16, z.read(i).decode() if "dist-info/" in i.filename and "licenses/" not in i.filename else None] for i in z.infolist()}))`;

function run(...args: string[]) {
  return Bun.spawnSync(["python3", ...args], { stdout: "pipe", stderr: "pipe" });
}

test("バイナリを .data/scripts に実行の権限で置き、RECORD に sha256 と大きさを書く", () => {
  const d = mkdtempSync(join(tmpdir(), "kumu-wheel-"));
  const binary = join(d, "kumu-linux-x64"), bytes = "\x7fELF fake";
  writeFileSync(binary, bytes);
  writeFileSync(join(d, "THIRD_PARTY_LICENSES.md"), `# 同梱した依存の許諾\n\n${notices}\n`);
  const r = run(script, binary, "linux-x64", "1.2.3-beta.4", join(d, "out"));
  expect(r.stderr.toString()).toBe("");
  const wheel = r.stdout.toString().trim();
  expect(wheel.endsWith("/kumu-1.2.3b4-py3-none-manylinux_2_28_x86_64.whl")).toBe(true);
  const files: Record<string, [number, string | null]> = JSON.parse(run("-c", read, wheel).stdout.toString());
  expect(Object.keys(files)).toEqual([
    "kumu-1.2.3b4.data/scripts/kumu",
    "kumu-1.2.3b4.dist-info/licenses/LICENSE",
    "kumu-1.2.3b4.dist-info/licenses/THIRD_PARTY_LICENSES.md",
    "kumu-1.2.3b4.dist-info/METADATA",
    "kumu-1.2.3b4.dist-info/WHEEL",
    "kumu-1.2.3b4.dist-info/RECORD",
  ]);
  expect(files["kumu-1.2.3b4.data/scripts/kumu"]![0]).toBe(0o100755);
  expect(files["kumu-1.2.3b4.dist-info/WHEEL"]![1]).toContain("Tag: py3-none-manylinux_2_28_x86_64\n");
  expect(files["kumu-1.2.3b4.dist-info/METADATA"]![1]).toContain("Version: 1.2.3b4\n");
  expect(files["kumu-1.2.3b4.dist-info/METADATA"]![1]).toContain("License-Expression: MIT AND LGPL-2.1-or-later AND (MIT OR Apache-2.0)\n");
  const digest = createHash("sha256").update(bytes).digest("base64url");
  expect(files["kumu-1.2.3b4.dist-info/RECORD"]![1]).toContain(`kumu-1.2.3b4.data/scripts/kumu,sha256=${digest},${bytes.length}\n`);
});

test("表にない target と、書き換えられない版では止める", () => {
  const d = mkdtempSync(join(tmpdir(), "kumu-wheel-"));
  const binary = join(d, "kumu");
  writeFileSync(binary, "");
  writeFileSync(join(d, "THIRD_PARTY_LICENSES.md"), "");
  expect(run(script, binary, "linux-x64", "1.0.0", d).stderr.toString()).toContain("linux-x64 の SPDX-License-Expression がない");
  writeFileSync(join(d, "THIRD_PARTY_LICENSES.md"), notices);
  expect(run(script, binary, "windows-x64", "1.0.0", d).stderr.toString()).toContain("target windows-x64");
  expect(run(script, binary, "linux-x64", "1.0.0-next.1", d).stderr.toString()).toContain("PEP 440");
});

function inspect(target: string, commands: Record<string, string>) {
  const d = mkdtempSync(join(tmpdir(), "kumu-wheel-check-"));
  try {
    const binary = join(d, "kumu");
    writeFileSync(binary, "not a binary");
    writeFileSync(join(d, "THIRD_PARTY_LICENSES.md"), notices);
    const built = run(script, binary, target, "1.0.0", d);
    expect(built.exitCode).toBe(0);
    for (const [name, body] of Object.entries(commands)) {
      writeFileSync(join(d, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    }
    return Bun.spawnSync(["sh", join(import.meta.dir, "check_wheel.sh"), built.stdout.toString().trim()], {
      env: { ...process.env, PATH: `${d}${delimiter}${process.env.PATH}` }, stdout: "pipe", stderr: "pipe",
    });
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}

const linuxCommands = {
  readelf: "printf '%s\\n' '0x1 (NEEDED) Shared library: [libc.so.6]'",
  objdump: "printf '%s\\n' '0000 DF *UND* GLIBC_2.17 memcpy'",
};

test("Linux の依存・シンボル検査が失敗したり空だったりしたら、wheel を通さない", () => {
  for (const command of ["readelf", "objdump"] as const) {
    for (const output of [`${linuxCommands[command]}\nexit 17`, "exit 0"]) {
      const result = inspect("linux-x64", { ...linuxCommands, [command]: output });
      expect(result.exitCode).not.toBe(0);
    }
  }
});

const macCommands = {
  otool: `if [ "$1" = "-l" ]; then
  printf '%s\\n' 'cmd LC_BUILD_VERSION' 'minos 13.0'
else
  printf '%s\\n' 'binary:' ' /usr/lib/libSystem.B.dylib (compatibility version 1.0.0)'
fi`,
};

test("macOS の検査は、読めた一部の出力が正しくてもコマンドの失敗で止める", () => {
  for (const flag of ["-l", "-L"]) {
    const result = inspect("darwin-arm64", {
      otool: `${macCommands.otool}\nif [ "$1" = "${flag}" ]; then exit 17; fi`,
    });
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr.toString()).toContain(`otool ${flag} に失敗した`);
  }
});

test("検査が成功して要求を満たす出力なら、両プラットフォームの wheel を通す", () => {
  for (const [target, commands] of [["linux-x64", linuxCommands], ["darwin-arm64", macCommands]] as const) {
    const result = inspect(target, commands);
    expect(result.exitCode).toBe(0);
    expect(result.stderr.toString()).toBe("");
    expect(result.stdout.toString()).toContain(target === "linux-x64" ? "glibc 2.17" : "minos 13.0");
  }
});

test("公開の前に、wheel 3 つの名前・版・SHA256SUMS と prerelease の印を確かめる", () => {
  const d = mkdtempSync(join(tmpdir(), "kumu-release-"));
  try {
    const rel = join(d, "rel"), binary = join(d, "kumu");
    writeFileSync(binary, "bin");
    writeFileSync(join(d, "THIRD_PARTY_LICENSES.md"), notices);
    const wheels = ["darwin-arm64", "linux-x64", "linux-arm64"].map((t) => run(script, binary, t, "1.0.0-rc.1", rel).stdout.toString().trim());
    const sums = wheels.map((w) => `${createHash("sha256").update(readFileSync(w)).digest("hex")}  ${basename(w)}`);
    const check = (tag: string, pre: string, lines = sums) => {
      writeFileSync(join(rel, "SHA256SUMS"), lines.join("\n") + "\n");
      return run(join(import.meta.dir, "check_release_wheels.py"), rel, tag, pre);
    };
    const ok = check("v1.0.0-rc.1", "true");
    expect(ok.stderr.toString()).toBe("");
    expect(ok.stdout.toString()).toBe("1.0.0rc1\n");
    expect(check("v1.0.0-rc.1", "false").stderr.toString()).toContain("prerelease");
    expect(check("v1.0.0-rc.2", "true").stderr.toString()).toContain("のはずが");
    expect(check("v1.0.0-rc.1", "true", sums.slice(1)).stderr.toString()).toContain("SHA-256");
    expect(check("v1.0.0-rc.1", "true", ["0".repeat(64) + sums[0]!.slice(64), ...sums.slice(1)]).stderr.toString()).toContain("SHA-256");
    writeFileSync(join(rel, "kumu-1.0.0rc1-py3-none-any.whl"), "");
    expect(check("v1.0.0-rc.1", "true").stderr.toString()).toContain("のはずが");
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("公開の environment に入るのは opt-in が小文字の true のときだけ", () => {
  const workflow = readFileSync(join(import.meta.dir, "../.github/workflows/publish.yml"), "utf8");
  const gate = workflow.split("  pypi-gate:\n")[1]!.split("  pypi:\n")[0]!;
  const body = gate.split("        run: |\n")[1]!;
  expect(gate).not.toContain("    environment:");
  expect(workflow.split("  pypi:\n")[1]).toContain("    needs: pypi-gate\n    if: needs.pypi-gate.outputs.enabled == 'true'");
  const d = mkdtempSync(join(tmpdir(), "kumu-publish-gate-"));
  try {
    for (const value of [undefined, "", "false", "TRUE", "True", "true"]) {
      const output = join(d, "output");
      writeFileSync(output, "");
      const env: NodeJS.ProcessEnv = { ...process.env, GITHUB_OUTPUT: output };
      delete env.PYPI_PUBLISH;
      if (value !== undefined) env.PYPI_PUBLISH = value;
      const result = Bun.spawnSync(["bash", "-e", "-o", "pipefail", "-c", body], {
        env, stdout: "pipe", stderr: "pipe",
      });
      expect(result.exitCode).toBe(0);
      expect(readFileSync(output, "utf8")).toBe(value === "true" ? "enabled=true\n" : "");
    }
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("公開 workflow は wheel の検証に失敗したら、出力や後続処理へ進まない", () => {
  const workflow = readFileSync(join(import.meta.dir, "../.github/workflows/publish.yml"), "utf8");
  const body = workflow.split("  pypi:\n")[1]!.match(/          gh release download[^]*?(?=      - uses: pypa\/)/)![0];
  for (const status of [0, 17]) {
    const d = mkdtempSync(join(tmpdir(), "kumu-publish-"));
    try {
      mkdirSync(join(d, "rel"));
      writeFileSync(join(d, "rel/SHA256SUMS"), "");
      const output = join(d, "output");
      writeFileSync(output, "");
      const result = Bun.spawnSync(["bash", "-e", "-o", "pipefail", "-c", `
gh() { :; }
python3() { echo 1.0.0rc1; return ${status}; }
${body}`], {
        cwd: d, env: { ...process.env, GITHUB_OUTPUT: output, TAG: "v1.0.0-rc.1", PRERELEASE: "true" },
        stdout: "pipe", stderr: "pipe",
      });
      expect(result.exitCode).toBe(status);
      expect(readFileSync(output, "utf8")).toBe(status === 0 ? "version=1.0.0rc1\n" : "");
      expect(existsSync(join(d, "rel/SHA256SUMS"))).toBe(status !== 0);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }
});

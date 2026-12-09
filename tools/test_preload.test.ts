import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

test("preload はシェルの KUMU_HOME を使わず、テスト専用の保存先にする", () => {
  const external = mkdtempSync(join(tmpdir(), "kumu-external-home-"));
  const root = fileURLToPath(new URL("..", import.meta.url));
  try {
    const code = `import { fitImage } from "./packages/slides-google/src/fit-png.ts"; fitImage(7, 3); console.log(process.env.KUMU_HOME);`;
    const child = Bun.spawnSync([process.execPath, "--preload", join(root, "tools/test_preload.ts"), "--eval", code], {
      cwd: root, env: { ...process.env, KUMU_HOME: external }, stdout: "pipe", stderr: "pipe",
    });
    expect({ exitCode: child.exitCode, stderr: child.stderr.toString() }).toEqual({ exitCode: 0, stderr: "" });
    expect(child.stdout.toString().trim()).toBe(join(root, "tmp/kumu-home"));
    expect(readdirSync(external)).toEqual([]);
  } finally {
    rmSync(external, { recursive: true, force: true });
  }
});

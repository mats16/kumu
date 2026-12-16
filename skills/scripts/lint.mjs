import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, delimiter, isAbsolute, join, resolve } from "node:path";

// Windows の npm は .cmd を置く。ファイル名をシェルに渡さず、隣のパッケージを Node で起動する。
function cli() {
  if (process.platform !== "win32") return ["kumu"];
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (!isAbsolute(dir)) continue;
    const exe = join(dir, "kumu.exe");
    if (existsSync(exe)) return [exe];
    if (!existsSync(join(dir, "kumu.cmd"))) continue;
    const entry = join(dir, basename(dir) === ".bin" ? ".." : "node_modules", "@mats16/kumu/cli.js");
    if (existsSync(entry)) return [process.execPath, entry];
  }
  return [];
}

let file;
try { file = JSON.parse(readFileSync(0, "utf8")).tool_input?.file_path; }
catch { process.exit(0); }
if (typeof file === "string" && /\.(?:html|json|md)$/i.test(file)) {
  const [command, ...args] = cli();
  if (!command) process.exit(0);
  const { status, stdout, stderr } = spawnSync(command, [...args, "lint", resolve(file), "--hook", "--brief"], {
    encoding: "utf8", timeout: 30_000,
  });
  // CLI が未導入か --hook に未対応なら、無関係なファイル の編集にもエラーが出るのを防ぐ。
  if (status === 0) {
    const report = [stdout, stderr].map(s => s.trim()).filter(s => s && s !== "No findings").join("\n");
    if (report) console.log(JSON.stringify({
      hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: `kumu lint (${file})\n${report}` },
    }));
  }
}

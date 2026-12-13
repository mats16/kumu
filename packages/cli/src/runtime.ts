import { KumuError } from "@kumu/core/errors";
import { readJson } from "@kumu/core/fs";
import { nodeFs } from "@kumu/core/fs-node";
import { ApiError } from "@kumu/google";
import { askedHelp, BOOLS, parseArgs } from "./args.ts";

export const out = (o: unknown) => console.log(typeof o === "string" ? o : JSON.stringify(o, null, 1));
export const say = (s: string) => process.stdout.write(s + "\n");

export const today = (): string => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export const LINT_HOOK_HELP = "--hook skips unrelated JSON silently and always exits 0, including on execution errors.";

// 後続の引数に値の欠落があっても、最初の位置引数で終了コードを決める。
function isLintHook(argv: string[]) {
  if (!argv.includes("--hook")) return false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!arg.startsWith("--")) return arg === "lint";
    if (!BOOLS.has(arg)) i++;
  }
  return false;
}

// lint の指摘（1）と実行エラー（2）は、フックのときだけ出力を残して 0 にする。
export async function runCli(main: (argv: string[]) => Promise<number | void>): Promise<void> {
  const argv = process.argv.slice(2);
  const hook = isLintHook(argv);
  try {
    if (hook && askedHelp(argv) === null) {
      const { pos } = parseArgs(argv);
      if (pos.length !== 2) throw new KumuError("lint には JSON ファイルを 1 つずつ渡す");
      // 設定や composer を読む前に対象を絞る。未対応の版や旧台帳には直し方を伝える。
      const input = readJson(pos[1]!, nodeFs()), version = input?.apiVersion;
      if (typeof version !== "string" || !/^(slides|docs|canvas|refs|references)\//.test(version)) return;
      if (input.kind === "theme" && (version === "slides/v1" || version === "docs/v1")) return;
    }
    const code = await main(argv);
    if (code !== undefined) process.exitCode = code;
  } catch (e) {
    console.error(e instanceof KumuError || e instanceof ApiError ? e.message : e);
    if (!hook) process.exit(2);
  }
  if (hook) process.exitCode = 0;
}

import { KumuError } from "@kumu/core/errors";
import { discoverDocument } from "@kumu/docs-core/frontmatter";
import { readJson } from "@kumu/core/fs";
import { nodeFs } from "@kumu/core/fs-node";
import { ApiError } from "@kumu/google";
import { askedHelp, isLintHook, parseArgs } from "./args.ts";

export const out = (o: unknown) => console.log(typeof o === "string" ? o : JSON.stringify(o, null, 1));
export const say = (s: string) => process.stdout.write(s + "\n");

export const today = (): string => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export const LINT_HOOK_HELP = "--hook skips unrelated files silently and always exits 0, including on execution errors.";

// lint の指摘（1）と実行エラー（2）は、フックのときだけ出力を残して 0 にする。
export async function runCli(main: (argv: string[]) => Promise<number | void>): Promise<void> {
  const argv = process.argv.slice(2);
  const hook = isLintHook(argv);
  try {
    if (hook && askedHelp(argv) === null) {
      const { pos } = parseArgs(argv);
      if (pos.length !== 2) throw new KumuError("Pass one source file at a time to lint");
      // 設定や composer を読む前に対象を絞る。未対応の版や旧台帳には直し方を伝える。
      const file = pos[1]!, fs = nodeFs();
      if (/\.md$/i.test(file)) {
        if (!discoverDocument(fs.readText(file), file)) return;
      } else if (/\.html$/i.test(file)) {
        const { hasSlideSections } = await import("@kumu/slides-html/source");
        if (!hasSlideSections(fs.readText(file))) return;
      } else {
        const input = readJson(file, fs), version = input?.apiVersion;
        if (typeof version !== "string" || !/^(docs|canvas|refs|references)\//.test(version)) return;
        if (input.kind === "theme" && version === "docs/v1") return;
      }
    }
    const code = await main(argv);
    if (code !== undefined) process.exitCode = code;
  } catch (e) {
    console.error(e instanceof KumuError || e instanceof ApiError ? e.message : e);
    if (!hook) process.exit(2);
  }
  if (hook) process.exitCode = 0;
}

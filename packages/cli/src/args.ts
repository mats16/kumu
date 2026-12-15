import { KumuError } from "@kumu/core/errors";

export type Args = { pos: string[]; flags: Map<string, string[]>; bools: Set<string> };
export const BOOLS: ReadonlySet<string> = new Set(["--claude-channel", "--rename-conflicts", "--hook", "--rebuild", "--status", "--remove", "--brief", "--base64", "--changed", "--lossless", "--force", "--text", "--no-open", "--feedback", "--claude", "--external", "--dry-run", "--online", "--execute-composer", "--no-suppress"]);

const HELP = ["--help", "-h", "help"];

function optionEnd(argv: string[]): number {
  const i = argv.indexOf("--");
  return i < 0 ? argv.length : i;
}

// 後続のオプションに値の欠落があっても、最初の位置引数で終了コードを決める。
export function isLintHook(argv: string[]): boolean {
  const end = optionEnd(argv), hook = argv.indexOf("--hook");
  return hook >= 0 && hook < end && firstCommand(argv) === "lint";
}

export function firstCommand(argv: string[]): string | undefined {
  const end = optionEnd(argv);
  for (let i = 0; i < end; i++) {
    const arg = argv[i]!;
    if (!arg.startsWith("--")) return arg;
    if (!BOOLS.has(arg)) i++;
  }
  return argv[end + 1];
}

/** argv だけを読む。環境変数は、コマンドのオプションを確かめた後に設定を埋める（使わないコマンドを止めないように）。 */
export function parseArgs(argv: string[], bools: ReadonlySet<string> = BOOLS, checkValueFlag?: (flag: string) => void): Args {
  const a: Args = { pos: [], flags: new Map(), bools: new Set() };
  const end = optionEnd(argv);
  for (let i = 0; i < end; i++) {
    const x = argv[i]!;
    if (bools.has(x)) a.bools.add(x);
    else if (x.startsWith("--")) {
      checkValueFlag?.(x);
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new KumuError(`Missing value for ${x}`);
      a.flags.set(x, [...(a.flags.get(x) ?? []), v]);
    } else a.pos.push(x);
  }
  if (end < argv.length) a.pos.push(...argv.slice(end + 1));
  if (a.pos[0] === "live" && a.bools.has("--feedback") && a.bools.has("--claude")) throw new KumuError("Choose either --claude or --feedback for live.");
  return a;
}

export const one = (a: Args, k: string): string | undefined => a.flags.get(k)?.at(-1);

// 環境変数や既定の探索先は子プロセスで加わるので、明示された共通オプションだけを渡す。
export function liveLintFlags(explicit: Args, allowed: readonly string[]): string[] {
  return [...explicit.flags].flatMap(([key, values]) =>
    allowed.includes(key) ? values.flatMap(value => [key, value]) : []);
}

/** --help / -h / help が指定されていれば対象コマンド名（または undefined）、そうでなければ null。 */
export function askedHelp(argv: string[]): string | undefined | null {
  const end = optionEnd(argv);
  let asked = argv[0] === "help" && end > 1 ? argv[1] : HELP.includes(argv[0]!) ? undefined : null;
  for (let i = 1; asked === null && i < end; i++) {
    const x = argv[i]!;
    if (x === "--help" || x === "-h") asked = argv[0];
    else if (x.startsWith("--") && !BOOLS.has(x) && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith("--")) i++; // parseArgs と同じく、値の -h はオプションにしない
  }
  return asked;
}

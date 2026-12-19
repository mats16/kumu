import { askedHelp, firstCommand, parseArgs } from "./args.ts";
import { relay, startHost } from "./live/relay.ts";

// Live の中継にはコンパイラ、画面、MCP SDK を読み込まない。
async function run(argv: string[], docs: boolean) {
  if (argv[0] === "--live-history") {
    const { readConversation } = await import("./live/claude-history.ts");
    console.log(JSON.stringify(await readConversation(JSON.parse(process.env.KUMU_HISTORY_REQUEST!))));
    return;
  }
  if (argv[0] === "--live-host") return startHost(argv[1]);
  if (askedHelp(argv) === null && (firstCommand(argv) === "live" || (!docs && argv[0] === "mcp" && (argv.length === 1 || (argv.length === 2 && argv[1] === "--claude-channel"))))) {
    const args = docs ? (await import("./doc-options.ts")).parseDocArgs(argv) : parseArgs(argv);
    if (!args.bools.has("--version")) {
      if (argv[0] === "mcp") return (await import("./live/mcp-local.ts")).stdioMcp(argv[1] === "--claude-channel");
      return relay(argv, args, docs);
    }
  }
  const { runCli } = await import("./runtime.ts");
  await runCli(docs ? (await import("./docs.ts")).main : (await import("./dispatch.ts")).main);
}

export function runEntry(bin: "kumu" | "kumu-docs") {
  run(process.argv.slice(2), bin === "kumu-docs").catch(e => { console.error(e.message); process.exit(2); });
}

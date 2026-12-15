import { fileURLToPath } from "node:url";

// dev の argv[1] は tools/dev.ts なので、lint とシェルの両方でこのモジュールから CLI を引く。
export function cliArgs() {
  return import.meta.url.includes("/$bunfs/") ? [] :
    [fileURLToPath(new URL(import.meta.url.endsWith(".ts") ? "./cli.ts" : "./cli.js", import.meta.url))];
}

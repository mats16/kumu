import { fileURLToPath } from "node:url";

// 利用者のキャッシュにテストのデータを混ぜない。Bun.spawn 側でも env: process.env を明示する。
process.env.KUMU_HOME = fileURLToPath(new URL("../tmp/kumu-home", import.meta.url));
delete process.env.KUMU_ROOT_DIR;

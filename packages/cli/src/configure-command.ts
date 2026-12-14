import { createInterface } from "node:readline";
import { AUTHOR_FIELDS, type Author } from "@kumu/core/author";
import { KumuError } from "@kumu/core/errors";
import { editableSettings, readConfig, saveSettings, type UiSettings } from "./config.ts";
import { out } from "./runtime.ts";

export async function configureCommand(): Promise<void> {
  const config = readConfig(), initial = editableSettings(config);
  const author: Author = {}, ui: UiSettings = {};
  const labels = { name: "氏名", role: "役職", company: "会社名" };
  // 端末の行編集に任せ、Bun でも Backspace を入力値に混ぜない。
  const input = createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity });
  const lines = input[Symbol.asyncIterator]();
  async function ask(label: string, current: string) {
    process.stderr.write(`${label}${current ? ` [${current.replaceAll("\n", "\\n")}]` : ""} > `);
    const line = await lines.next();
    if (line.done) throw new KumuError("入力が途中で終了したため、設定を保存しませんでした。kumu configure でやり直してください");
    const answer = line.value.trim();
    return answer === "-" ? "" : answer || undefined;
  }
  process.stderr.write(`設定先 ${config.path}\nEnter で現在の値を維持、- で削除、Ctrl+C で中止します。\n`);
  try {
    for (const key of AUTHOR_FIELDS) {
      const answer = await ask(`${labels[key]} (author.${key})`, initial.author[key]);
      if (answer !== undefined) author[key] = answer;
    }
    const copyright = await ask("著作権表示 (未設定なら会社名から自動生成)", initial.copyright);
    for (;;) {
      const language = await ask("Live の表示言語 (ja / en、未設定ならブラウザーに従う)", initial.language ?? "");
      if (language === undefined) break;
      if (language === "" || language === "ja" || language === "en") {
        ui.language = language || undefined;
        break;
      }
      process.stderr.write("ja または en を入力してください。\n");
    }
    await saveSettings({ author, copyright, ...ui });
    out(config.path);
  } finally { input.close(); }
}

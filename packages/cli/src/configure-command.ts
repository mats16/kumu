import { createInterface } from "node:readline";
import { AUTHOR_FIELDS, type Author } from "@kumu/core/author";
import { KumuError } from "@kumu/core/errors";
import { editableSettings, readConfig, saveSettings, type UiSettings } from "./config.ts";
import { out } from "./runtime.ts";

export async function configureCommand(): Promise<void> {
  const config = readConfig(), initial = editableSettings(config);
  const author: Author = {}, ui: UiSettings = {};
  const labels = { name: "Name", role: "Role", company: "Company" };
  // 端末の行編集に任せ、Bun でも Backspace を入力値に混ぜない。
  const input = createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity });
  const lines = input[Symbol.asyncIterator]();
  async function ask(label: string, current: string) {
    process.stderr.write(`${label}${current ? ` [${current.replaceAll("\n", "\\n")}]` : ""} > `);
    const line = await lines.next();
    if (line.done) throw new KumuError("Input ended before settings were saved. Run kumu configure again.");
    const answer = line.value.trim();
    return answer === "-" ? "" : answer || undefined;
  }
  process.stderr.write(`Settings file: ${config.path}\nPress Enter to keep a value, type - to clear it or press Ctrl+C to cancel.\n`);
  try {
    for (const key of AUTHOR_FIELDS) {
      const answer = await ask(`${labels[key]} (author.${key})`, initial.author[key]);
      if (answer !== undefined) author[key] = answer;
    }
    const copyright = await ask("Copyright (defaults to a notice based on the company name)", initial.copyright);
    for (;;) {
      const language = await ask("Live language (ja / en, defaults to the browser language)", initial.language ?? "");
      if (language === undefined) break;
      if (language === "" || language === "ja" || language === "en") {
        ui.language = language || undefined;
        break;
      }
      process.stderr.write("Enter ja or en.\n");
    }
    await saveSettings({ author, copyright, ...ui });
    out(config.path);
  } finally { input.close(); }
}

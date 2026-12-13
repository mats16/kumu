// 許諾の条件を推定して削らず、原文の塊を完全一致で共有する（docs/licenses.md）。
import { readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";

export function noticeReferences(markdown: string): string[] {
  return [...new Set([...markdown.matchAll(/\]\((https:\/\/(?:github\.com|npmjs\.com)\/[^)\s]+)\)/g)].map((m) => m[1]!).filter((url) => {
    const u = new URL(url);
    return u.hostname !== "github.com" || u.pathname.split("/").filter(Boolean).length >= 2;
  }))].sort();
}

const LEGAL = /copyright|©|permission is hereby granted|redistribution and use|licensed under|subject to the terms|SPDX-License-Identifier|public domain|license/i;
const COPYRIGHT = /\bcopyright\b|©|\(c\)\s*\d{4}/i;
const LICENSE_NAME = /^(licen[cs]e|copying|notice|copyright|patents)([._-]|$)/i;
// 配布物に入らない場所（試験・ベンチマーク・例・文書）
export const NOT_SHIPPED = /(^|\/)(tests?|testing|test[_-]?data|fuzz(ing)?|bench(es|marks?)?|examples?|docs?|win32|LayoutTests|JSTests|PerformanceTests)(\/|$)/i;

// キーワードは塊を選ぶためだけに使う。本文の終わりや著作権者を推定すると、条件や続きの行を落とす。
export function sourceNotices(dir: string, files: string[]): string[] {
  const blocks = new Set<string>();
  for (const file of files) {
    const path = join(dir, file);
    if (statSync(path).size > 32 << 20) throw new Error(`${path} は大きすぎて表示を確かめられない`);
    const bytes = readFileSync(path);
    if (bytes.includes(0)) continue;
    const text = bytes.toString("utf8");
    if (LICENSE_NAME.test(basename(file))) { blocks.add(text.trim()); continue; }
    const taken: { start: number; end: number }[] = [];
    for (const m of text.matchAll(/(?:^[\t ]*(?:\/\/|#|;|--)[^\n]*(?:\n|$))+|\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/gm)) {
      if (LEGAL.test(m[0])) {
        blocks.add(m[0].trim());
        taken.push({ start: m.index, end: m.index + m[0].length });
      }
    }
    const readme = /^readme/i.test(basename(file)) && text.match(/^##? Licen[cs]e\s*\n([\s\S]*)/im);
    if (readme) {
      blocks.add(readme[1]!.trim());
      taken.push({ start: readme.index!, end: text.length });
    }
    // コメント外や未対応の記法でも、途中で折れた表示を落とさないよう段落ごと残す。
    for (const m of text.matchAll(/[^\r\n]+(?:\r?\n(?![\t ]*\r?\n)[^\r\n]+)*/g)) {
      const uncovered = [...m[0].matchAll(new RegExp(COPYRIGHT.source, "gi"))].some((c) => !taken.some((t) => m.index + c.index >= t.start && m.index + c.index < t.end));
      if (uncovered) blocks.add(m[0].trim());
    }
  }
  return [...blocks];
}

export class NoticeBook {
  private ids = new Map<string, string>();
  private texts: string[] = [];
  private prefix: string;
  constructor(prefix: string) { this.prefix = prefix; }
  private id(text: string): string {
    if (!this.ids.has(text)) { this.texts.push(text); this.ids.set(text, `${this.prefix}${this.texts.length}`); }
    return this.ids.get(text)!;
  }
  entries(level: string, items: { title: string; texts: string[] }[]): string {
    const groups = new Map<string, { titles: string[]; ids: string[] }>();
    for (const item of items) {
      const ids = [...new Set(item.texts.map((t) => t.trim()).filter(Boolean).map((t) => this.id(t)))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      if (!ids.length) throw new Error(`${item.title} の表示が空`);
      const key = JSON.stringify(ids);
      if (!groups.has(key)) groups.set(key, { titles: [], ids });
      groups.get(key)!.titles.push(item.title);
    }
    return [...groups.values()].map((g) => `${level} ${g.titles.join(", ")}\n\nLicense texts: ${g.ids.map((i) => `[${i}]`).join(" ")}\n`).join("\n");
  }
  appendix(level: string): string {
    return this.texts.map((t, i) => `${level} [${this.prefix}${i + 1}]\n\n${t}\n`).join("\n");
  }
}

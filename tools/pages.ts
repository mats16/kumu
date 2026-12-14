import { $ } from "bun";
import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const site = "https://mats16.github.io/kumu/";
const repo = "https://github.com/mats16/kumu";
const raw = "https://raw.githubusercontent.com/mats16/kumu/main";
const root = "dist/pages";
const groups = {
  "Start here": [
    ["index", "Developer guide", "Find code, run checks and choose a reference"],
    ["architecture", "Architecture", "Trace the three compilers and their outputs", "docs/architecture/README.md"],
    ["agent-first", "Designing for agents", "Name commands and write actionable errors"],
  ],
  "Implementation": [
    ["new-element", "Components and settings", "Extend the schema and layout engine"],
    ["slides-layouts", "Page layouts", "Place slide content in named theme areas"],
    ["rendering", "Text and rendering", "Resolve lines, fonts and SVG geometry"],
    ["docs-core", "Docs core", "Compile Markdown and paginate previews", "packages/docs-core/README.md"],
    ["docs-google", "Docs adapter", "Encode documents for Google Docs", "packages/docs-google/README.md"],
    ["docs-layout-measurements", "Document spacing", "Check line pitch and paragraph measurements"],
  ],
  "Verification and release": [
    ["lint", "Lint rules", "Trace diagnostics and suppressions"],
    ["compare", "Visual comparison", "Measure differences against Google Slides"],
    ["live-check", "Integration checks", "Reproduce live tests and interpret historical results"],
    ["licenses", "Licenses", "Audit dependency notices and source archives"],
    ["release", "Releases", "Review release procedures and version history"],
  ],
};
const jaGroups = {
  "はじめに": [
    ["index", "開発者ガイド", "変更箇所を探して検証する"],
    ["architecture", "アーキテクチャ", "3 形式の処理を図と文章で追う"],
    ["agent-first", "エージェント向け設計", "名前やエラーの曖昧さを防ぐ"],
  ],
  "実装": [
    ["new-element", "部品と設定の追加", "スキーマ、配置、描画を拡張する"],
    ["slides-layouts", "ページレイアウト", "テーマの領域に要素を配置する"],
    ["rendering", "文字組みと描画", "文字の計測と改行位置を調べる"],
    ["docs-core", "文書コンパイラ", "Markdown からページを組む"],
    ["docs-google", "Google ドキュメント", "文書をリクエストに変換する"],
    ["docs-layout-measurements", "段落の間隔", "行送りと余白の実測値を確認する"],
  ],
  "検証と配布": [
    ["lint", "lint の実装", "診断と抑制を追う"],
    ["compare", "表示の比較", "Google と手元の描画の差を測る"],
    ["live-check", "結合テスト", "実環境での検証条件を確認する"],
    ["licenses", "ライセンス表記", "同梱物と対応ソースを確認する"],
    ["release", "リリース", "配布物と公開手順を確認する"],
  ],
};

rmSync(root, { recursive: true, force: true });
for (const lang of ["en", "ja"]) {
  const ja = lang === "ja";
  const other = ja ? "en" : "ja";
  const base = ja ? site + "ja/" : site;
  const out = ja ? root + "/ja" : root;
  const docs = ja ? "docs/ja" : "docs";
  const sections = Object.entries(ja ? jaGroups : groups);
  const pages = sections.flatMap(([, entries]) => entries).map(([id, title, description, path]) =>
    ({ id, title, description, path: path ?? `${docs}/${id}.md` }));
  const byPath = new Map(pages.map(page => [page.path, page.id]));
  for (const path of new Bun.Glob(`${docs}/*.md`).scanSync(".")) assert(byPath.has(path), `Add ${path} to the Pages index`);

  const deck = [`${docs}/architecture/deck.json`, "--copyright", "© 2026 mats16"];
  await $`bun packages/cli/src/slides.ts lint ${deck}`;
  await $`bun packages/cli/src/slides.ts html ${deck} --out ${out}/deck`;
  const viewer = `${out}/deck/index.html`;
  const html = await Bun.file(viewer).text();
  assert(html.includes('<html lang="ja">'));
  if (!ja) await Bun.write(viewer, html.replace('<html lang="ja">', '<html lang="en">'));
  await Bun.write(`${out}/pages.css`, Bun.file("tools/pages.css"));

  const intro = ja
    ? `# kumu 開発者ガイド\n\n> main の実装と検証を扱います。[英語版の索引](${site}llms.txt)には計測とリリースの詳細記録があります。\n`
    : "# kumu developer documentation\n\n> Implementation and testing of kumu on main. For authoring and public APIs, see the [skills](" + repo + "/tree/main/skills). [Japanese index](" + site + "ja/llms.txt)\n";
  let index = intro;
  let full = intro;
  for (const [group, entries] of sections) {
    index += `\n## ${group}\n\n`;
    for (const [id, title, description] of entries) index += `- [${title}](${base}${id}.md): ${description}\n`;
  }
  index += `\n## Optional\n\n- [${ja ? "日本語版の全文" : "All developer pages"}](${base}llms-full.txt)\n- [${ja ? "開発規約（英語）" : "Repository conventions"}](${raw}/AGENTS.md)\n`;
  index += `- [${ja ? "ブラウザーへの組み込み（英語）" : "Browser integration"}](${raw}/skills/kumu-slides/references/frontend.md)\n`;
  for (const skill of [...new Bun.Glob("skills/*/SKILL.md").scanSync(".")].sort()) {
    index += `- [${skill.split("/")[1]}](${raw}/${skill})\n`;
  }
  await Bun.write(`${out}/llms.txt`, index);

  for (const { id, title, path } of pages) {
    // 個人の Drive にある計測用ファイルへのリンクは公開版から外す。
    const source = readFileSync(path, "utf8").replace(/\[([^\]]+)\]\(https:\/\/(?:drive|docs)\.google\.com\/[^)]+\)/g, "$1");
    // Markdown は単独でも読める絶対 URL、HTML はローカルでも開ける相対 URL にする。
    function links(format: "md" | "html") {
      return source.replace(/\]\(([^)\s]+)\)/g, (match, href: string) => {
        if (/^(?:[a-z]+:|#)/i.test(href)) return match;
        const [file, fragment] = href.split("#");
        const target = join(dirname(path), file);
        assert(existsSync(target), `${path}: missing ${target}`);
        const page = byPath.get(target);
        const url = page ? (format === "md" ? base : "") + page + "." + format
          : `${repo}/${statSync(target).isDirectory() ? "tree" : "blob"}/main/${target}`;
        return `](${url}${fragment ? "#" + fragment : ""})`;
      });
    }
    const md = links("md");
    await Bun.write(`${out}/${id}.md`, md);
    full += `\n---\n\n${ja ? "原文" : "Source"}: ${base}${id}.md\n\n${md}\n`;
    const nav = sections.map(([group, entries]) => `<h2>${group}</h2>` +
      entries.map(([key, label]) => `<a href="${key}.html"${key === id ? ' aria-current="page"' : ""}>${label}</a>`).join("")).join("");
    let body = Bun.markdown.html(links("html"), { headings: { ids: true }, tables: true, noHtmlBlocks: true, noHtmlSpans: true });
    if (id === "architecture") body = body.replace("</p>", `</p><iframe title="${ja ? "kumu の仕組み" : "Inside kumu slide deck"}" src="deck/index.html" allowfullscreen></iframe>`);
    assert(body.includes("<h1 "), `Missing title in ${path}`);
    await Bun.write(`${out}/${id}.html`, `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · kumu</title><link rel="stylesheet" href="pages.css">
<link rel="alternate" hreflang="en" href="${site}${id}.html">
<link rel="alternate" hreflang="ja" href="${site}ja/${id}.html">
<link rel="alternate" type="text/markdown" href="${id}.md"></head>
<body><header><a href="index.html"><strong>kumu</strong> ${ja ? "開発者ガイド" : "Developer docs"}</a>
<a hreflang="${other}" lang="${other}" href="${ja ? "../" : "ja/"}${id}.html">${ja ? "English" : "日本語"}</a>
<a class="jump" href="#contents">${ja ? "目次" : "Contents"}</a><a href="llms.txt">llms.txt</a><a href="${repo}">GitHub</a></header>
<div class="layout"><nav id="contents" aria-label="${ja ? "開発者ガイド" : "Developer documentation"}">${nav}</nav>
<main><aside><a href="${id}.md">Markdown</a> · <a href="${repo}/blob/main/${path}">${ja ? "原稿" : "Source"}</a></aside>
  ${body}</main></div></body></html>`);
  }
  await Bun.write(`${out}/llms-full.txt`, full);
}

for (const out of [root, root + "/ja"]) {
  for (const [id] of Object.values(groups).flat()) {
    const markdown = readFileSync(`${out}/${id}.md`, "utf8");
    for (const name of ["llms.txt", "llms-full.txt"]) {
      const content = readFileSync(`${out}/${name}`, "utf8");
      assert(content.includes(name === "llms.txt" ? `/${id}.md)` : markdown), `${name}: missing ${id}`);
    }
    const page = readFileSync(`${out}/${id}.html`, "utf8");
    if (id === "architecture") assert(page.includes('<iframe '));
    for (const [, link] of page.matchAll(/(?:href|src)="([^"]+)"/g)) {
      if (link.startsWith("https:") || link.startsWith("http:")) continue;
      const [file, anchor] = link.split("#");
      const target = join(out, file || `${id}.html`);
      assert(existsSync(target), `${id}: missing ${link}`);
      if (anchor) assert(readFileSync(target, "utf8").includes(`id="${anchor}"`), `${id}: missing ${link}`);
    }
  }
}

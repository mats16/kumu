import { $ } from "bun";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const site = "https://mats16.github.io/kumu/";
const repo = "https://github.com/mats16/kumu";
const raw = "https://raw.githubusercontent.com/mats16/kumu/main";
const root = "dist/pages";
const sections = [
  { en: "Get started", ja: "はじめに", pages: [
    ["index", "Your first slide", "最初のスライド", "Create a local JSON deck from two files"],
    ["tour", "Interactive tour", "スライドで見る使い方", "Choose a format and follow an example"],
    ["install", "Install and configure", "導入と設定", "Install the CLI and add skills to a coding agent"],
  ] },
  { en: "Create", ja: "資料を作る", pages: [
    ["slides", "Slides", "スライド", "Add a diagram, choose a theme and render pages"],
    ["documents", "Documents", "文書", "Write Markdown with docs/v1 YAML front matter"],
    ["canvas", "Canvas", "ホワイトボード", "Connect nodes in canvas/v1 and export a board"],
    ["research", "Sources and images", "出典と画像", "Search local files, cite facts and reuse assets"],
  ] },
  { en: "Review and share", ja: "確認と共有", pages: [
    ["preview", "Preview and lint", "プレビューと lint", "Check diagnostics, inspect images and use Live"],
    ["google", "Publish to Google", "Google に公開", "Create or update Slides and Docs safely"],
    ["embed", "Web and Node.js", "Web と Node.js", "Embed HTML or use the viewer and npm library"],
  ] },
];
const pages = sections.flatMap(section => section.pages);

rmSync(root, { recursive: true, force: true });
for (const lang of ["en", "ja"] as const) {
  const ja = lang === "ja";
  const other = ja ? "en" : "ja";
  const base = ja ? site + "ja/" : site;
  const out = ja ? root + "/ja" : root;
  const docs = ja ? "skills/guide/ja" : "skills/guide";
  const byPath = new Map(pages.map(([id]) => [`${docs}/${id}.md`, id]));
  for (const path of new Bun.Glob(`${docs}/*.md`).scanSync(".")) assert(byPath.has(path), `Add ${path} to the Pages index`);

  const deck = [`${docs}/tour/deck.json`, "--copyright", "© 2026 mats16"];
  await $`bun packages/cli/src/slides.ts lint ${deck}`;
  await $`bun packages/cli/src/slides.ts html ${deck} --out ${out}/deck`;
  const viewer = `${out}/deck/index.html`;
  const html = await Bun.file(viewer).text();
  assert(html.includes('<html lang="ja">'));
  if (!ja) await Bun.write(viewer, html.replace('<html lang="ja">', '<html lang="en">'));
  await Bun.write(`${out}/pages.css`, Bun.file("tools/pages.css"));

  for (const [id, enTitle, jaTitle] of pages) {
    const title = ja ? jaTitle : enTitle;
    const path = `${docs}/${id}.md`;
    const source = readFileSync(path, "utf8");
    // Markdown は単独でも読める絶対 URL、HTML はローカルでも開ける相対 URL にする。
    function links(format: "md" | "html") {
      return source.replace(/\]\(([^)\s]+)\)/g, (match, href: string) => {
        if (/^(?:[a-z]+:|#)/i.test(href)) return match;
        const [file, fragment] = href.split("#");
        const target = join(dirname(path), file);
        assert(existsSync(target), `${path}: missing ${target}`);
        const page = byPath.get(target);
        const url = page ? (format === "md" ? base : "") + page + "." + format
          : format === "md" ? `${raw}/${target}` : `${repo}/blob/main/${target}`;
        return `](${url}${fragment ? "#" + fragment : ""})`;
      });
    }
    await Bun.write(`${out}/${id}.md`, links("md"));
    const nav = sections.map(section => `<h2>${section[lang]}</h2>` +
      section.pages.map(([key, en, jp]) => `<a href="${key}.html"${key === id ? ' aria-current="page"' : ""}>${ja ? jp : en}</a>`).join("")).join("");
    let body = Bun.markdown.html(links("html"), { headings: { ids: !ja }, tables: true, noHtmlBlocks: true, noHtmlSpans: true });
    if (id === "tour") body = body.replace("</p>", `</p><iframe title="${ja ? "kumu の使い方" : "Create with kumu"}" src="deck/index.html" allowfullscreen></iframe>`);
    assert(/<h1[ >]/.test(body), `Missing title in ${path}`);
    await Bun.write(`${out}/${id}.html`, `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · kumu</title><link rel="stylesheet" href="pages.css">
<link rel="alternate" hreflang="en" href="${site}${id}.html">
<link rel="alternate" hreflang="ja" href="${site}ja/${id}.html">
<link rel="alternate" type="text/markdown" href="${id}.md"></head>
<body><header><a href="index.html"><strong>kumu</strong> ${ja ? "使い方ガイド" : "User guide"}</a>
<a hreflang="${other}" lang="${other}" href="${ja ? "../" : "ja/"}${id}.html">${ja ? "English" : "日本語"}</a>
<a class="jump" href="#contents">${ja ? "目次" : "Contents"}</a><a href="${ja ? "../" : ""}llms.txt">llms.txt</a><a href="${repo}">GitHub</a></header>
<div class="layout"><nav id="contents" aria-label="${ja ? "使い方ガイド" : "User guide"}">${nav}</nav>
<main><aside><a href="${id}.md">Markdown</a> · <a href="${repo}/blob/main/${path}">${ja ? "原稿" : "Source"}</a></aside>
  ${body}</main></div></body></html>`);
  }
}

const intro = `# kumu user guide

> Create presentations, documents and whiteboards with the kumu CLI and JavaScript library. These pages track main. Check the installed version with \`kumu --version\`. Local previews do not write to Google. Only publish when authorized.
`;
let index = intro;
let full = intro;
for (const section of sections) {
  index += `\n## ${section.en}\n\n`;
  for (const [id, title, , description] of section.pages) {
    const url = `${site}${id}.md`;
    index += `- [${title}](${url}): ${description}\n`;
    full += `\n---\n\nSource: ${url}\n\n${readFileSync(`${root}/${id}.md`, "utf8")}`;
  }
}
index += "\n## Detailed references\n\n";
for (const path of [...new Bun.Glob("skills/*/**/*.md").scanSync(".")].sort()) {
  if (!path.endsWith("/SKILL.md") && !path.includes("/references/") && !path.startsWith("skills/kumu-mode/")) continue;
  const title = readFileSync(path, "utf8").match(/^# (.+)$/m)?.[1] ?? path;
  index += `- [${path.split("/")[1]} · ${title}](${raw}/${path})\n`;
}
index += `\n## Optional\n\n- [Complete user guide](${site}llms-full.txt)\n`;
await Bun.write(`${root}/llms.txt`, index);
await Bun.write(`${root}/llms-full.txt`, full);

assert(index.includes("kumu-slides/references/components.md"));
assert(index.includes("kumu-help/SKILL.md") && index.includes("setup-kumu/SKILL.md"));
assert(index.includes("kumu-mode/playbooks/proposal.md") && index.includes("kumu-mode/production.md"));
assert(!existsSync(`${root}/ja/llms.txt`) && !existsSync(`${root}/ja/llms-full.txt`));
for (const out of [root, root + "/ja"]) {
  for (const [id] of pages) {
    const page = readFileSync(`${out}/${id}.html`, "utf8");
    if (id === "tour") assert(page.includes('<iframe '));
    for (const [, link] of page.matchAll(/(?:href|src)="([^"]+)"/g)) {
      if (link.startsWith("https:") || link.startsWith("http:")) continue;
      const [file, anchor] = link.split("#");
      const target = join(out, file || `${id}.html`);
      assert(existsSync(target), `${id}: missing ${link}`);
      if (anchor) assert(readFileSync(target, "utf8").includes(`id="${anchor}"`), `${id}: missing ${link}`);
    }
  }
}

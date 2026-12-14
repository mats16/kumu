import { $ } from "bun";
import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const base = "https://mats16.github.io/kumu/";
const repo = "https://github.com/mats16/kumu";
const raw = "https://raw.githubusercontent.com/mats16/kumu/main";
const out = "dist/pages";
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
const pages = Object.values(groups).flat().map(([id, title, description, path]) =>
  ({ id, title, description, path: path ?? `docs/${id}.md` }));
const byPath = new Map(pages.map(page => [page.path, page.id]));
for (const path of new Bun.Glob("docs/*.md").scanSync(".")) assert(byPath.has(path), `Add ${path} to the Pages index`);

rmSync(out, { recursive: true, force: true });
const deck = ["docs/architecture/deck.json", "--copyright", "© 2026 mats16"];
await $`bun packages/cli/src/slides.ts lint ${deck}`;
await $`bun packages/cli/src/slides.ts html ${deck} --out ${out}/deck`;
const viewer = `${out}/deck/index.html`;
const html = await Bun.file(viewer).text();
assert(html.includes('<html lang="ja">'));
await Bun.write(viewer, html.replace('<html lang="ja">', '<html lang="en">'));
await Bun.write(`${out}/pages.css`, Bun.file("tools/pages.css"));

const intro = "# kumu developer documentation\n\n> Implementation and testing of kumu on main. For authoring and public APIs, see the [skills](" + repo + "/tree/main/skills).\n";
let index = intro;
let full = intro;
for (const [group, entries] of Object.entries(groups)) {
  index += `\n## ${group}\n\n`;
  for (const [id, title, description] of entries) index += `- [${title}](${base}${id}.md): ${description}\n`;
}
index += `\n## Optional\n\n- [All developer pages](${base}llms-full.txt)\n- [Repository conventions](${raw}/AGENTS.md)\n`;
index += `- [Browser integration](${raw}/skills/kumu-slides/references/frontend.md)\n`;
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
  full += `\n---\n\nSource: ${base}${id}.md\n\n${md}\n`;
  const nav = Object.entries(groups).map(([group, entries]) => `<h2>${group}</h2>` +
    entries.map(([key, label]) => `<a href="${key}.html"${key === id ? ' aria-current="page"' : ""}>${label}</a>`).join("")).join("");
  let body = Bun.markdown.html(links("html"), { headings: { ids: true }, tables: true, noHtmlBlocks: true, noHtmlSpans: true });
  if (id === "architecture") body = body.replace("</p>", `</p><iframe title="Inside kumu slide deck" src="deck/index.html" allowfullscreen></iframe>`);
  assert(body.includes("<h1 "), `Missing title in ${path}`);
  await Bun.write(`${out}/${id}.html`, `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · kumu</title><link rel="stylesheet" href="pages.css">
<link rel="alternate" type="text/markdown" href="${id}.md"></head>
<body><header><a href="index.html"><strong>kumu</strong> Developer docs</a>
<a class="jump" href="#contents">Contents</a><a href="llms.txt">llms.txt</a><a href="${repo}">GitHub</a></header>
<div class="layout"><nav id="contents" aria-label="Developer documentation">${nav}</nav>
<main><aside><a href="${id}.md">Markdown</a> · <a href="${repo}/blob/main/${path}">Source</a></aside>
${body}</main></div></body></html>`);
}
await Bun.write(`${out}/llms-full.txt`, full);

for (const { id } of pages) {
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

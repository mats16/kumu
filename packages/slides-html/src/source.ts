import { loadReferences, resolveReferences } from "@kumu/slides-core/spec/references";
import { isIconifyName } from "@kumu/core/icons";
import { imageSize } from "@kumu/core/image";
import { relative, isAbsolute, sep } from "node:path";
import { parse, serializeOuter, type DefaultTreeAdapterMap } from "parse5";
import { remoteType } from "@kumu/core/remote";
import { checkThemeSelection } from "@kumu/elements/spec/schema";
import { KumuError } from "@kumu/core/errors";
import type { HtmlOrigin } from "@kumu/core/origin";
import { inputFile, type VirtualFS } from "@kumu/core/fs";

type Element = DefaultTreeAdapterMap["element"];
const attr = (el: Element, name: string) => el.attrs.find(a => a.name === name)?.value;
const plain = (el: Element): string =>
  el.childNodes.map(n => ("value" in n ? n.value : "tagName" in n ? (n.tagName === "br" ? "\n" : plain(n)) : "")).join("");
const elements = (el: DefaultTreeAdapterMap["parentNode"]) => el.childNodes.filter((n): n is Element => "tagName" in n);
const allowed = new Set(
  "section article header footer main aside div p span h1 h2 h3 h4 h5 h6 strong em i b u s a br small code pre figure figcaption img ul ol li table thead tbody tfoot tr td th".split(
    " ",
  ),
);

const svgTags = new Set("svg g rect circle line ellipse path polygon polyline text tspan defs linearGradient radialGradient stop".split(" "));

function utf8(file: string, fs: VirtualFS) {
  const bytes = inputFile(file, () => fs.readBytes(file));
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new KumuError(`${file}: Save HTML and CSS as UTF-8 before opening or publishing them.`);
  }
}

function takeNotes(page: Element) {
  const notes = elements(page).filter(n => n.tagName === "aside" && attr(n, "data-notes") !== undefined);
  page.childNodes = page.childNodes.filter(n => !notes.includes(n as Element));
  return notes;
}

export const inlineTag = (tag: string) => /^(span|strong|b|i|em|a|u|s|small|code|br)$/.test(tag);

function pageFields(page: Element) {
  takeNotes(page);
  const fields: string[] = [];
  function visit(block: Element) {
    let text = "";
    function flush() {
      if (text.trim()) fields.push(text.trim());
      text = "";
    }
    for (const child of block.childNodes) {
      if ("value" in child) text += child.value;
      else if ("tagName" in child) {
        if (inlineTag(child.tagName)) text += child.tagName === "br" ? "\n" : plain(child);
        else { flush(); visit(child); }
      }
    }
    flush();
  }
  visit(page);
  return fields;
}

// BOM を空白に置き換え、原稿上の位置を保ったまま本文扱いを防ぐ。
function parseHtml(text: string, sourceCodeLocationInfo = false) {
  return parse(text.replace(/^\uFEFF/, " "), { sourceCodeLocationInfo });
}

// 一覧と検索では、リンク先の CSS や画像を開かない。
function slideSections(text: string) {
  if (!/data-slide/i.test(text)) return;
  const html = elements(parseHtml(text))[0]!;
  const body = elements(html).find(e => e.tagName === "body");
  if (!body) return;
  const pages = elements(body).filter(e => e.tagName === "section" && attr(e, "data-slide") !== undefined);
  return { html, pages };
}

export function hasSlideSections(text: string) {
  return !!slideSections(text)?.pages.length;
}

export function htmlSummary(text: string) {
  const doc = slideSections(text);
  if (!doc) return;
  const { html } = doc;
  const pages = doc.pages.filter(e => attr(e, "id"));
  if (!pages.length) return;
  const title = elements(html).flatMap(elements).find(e => e.tagName === "title");
  const meta = elements(html).find(e => e.tagName === "head");
  const refs = meta && elements(meta).find(e => e.tagName === "meta" && attr(e, "name")?.toLowerCase() === "kumu-refs");
  const ledger = refs && attr(refs, "content")?.trim();
  const bindings = ledger ? { refs: ledger, pageFacts: pages.map(p => attr(p, "data-facts")?.trim().split(/\s+/) ?? []) } : {};
  return { ...bindings, title: title ? plain(title).trim() : "", pageCount: pages.length, fields: () => pages.map(pageFields) };
}

function parseSlideHtml(file: string, fs: VirtualFS) {
  const raw = utf8(file, fs);
  const doc = parseHtml(raw, true);
  const html = elements(doc)[0]!;
  const head = elements(html).find(e => e.tagName === "head")!;
  if (!elements(html).some(e => e.tagName === "body")) throw new KumuError(`${file}: Use a document body with slide sections.`);
  const data: Record<string, unknown> = { kind: "deck", name: fs.basename(file) };
  const seen = new Set<string>();
  for (const container of elements(html))
    for (const el of elements(container)) {
      if (el.tagName === "title" && container === head) data.name = plain(el).trim() || data.name;
      if (el.tagName !== "meta") continue;
      const name = attr(el, "name")?.toLowerCase();
      if (!name || (!name.startsWith("kumu-") && name !== "description")) continue;
      const loc = el.sourceCodeLocation!;
      const origin: HtmlOrigin = { file, line: loc.startLine, range: [loc.startOffset, loc.endOffset] };
      const fail = (msg: string) => new KumuError(`${file}:${origin.line}: ${msg}`, origin);
      if (container !== head || seen.has(name)) throw fail(`Use one <meta name="${name}"> in the document head.`);
      seen.add(name);
      const value = attr(el, "content")?.trim();
      if (value === undefined || (!value && name !== "description")) throw fail(`Set content on <meta name="${name}">.`);
      if (name === "description") data.description = value;
      else if (name === "kumu-refs") data.refs = value;
      else if (name === "kumu-theme") data.theme_name = value;
      else if (name === "kumu-theme-file") data.theme_file = value;
      else if (name === "kumu-google-file-id") {
        data.remote = { google: { fileId: value } };
        if (!remoteType.check(data.remote)) throw fail("Set kumu-google-file-id to the Google Slides file ID only.");
      } else throw fail(`Unknown meta name "${name}". Use kumu-refs, kumu-theme, kumu-theme-file or kumu-google-file-id.`);
    }
  checkThemeSelection(data, file);
  // 原稿全体の再シリアライズを避け、暗黙の head なら本文より前に差し込む。
  const at =
    head.sourceCodeLocation?.endTag?.startOffset ??
    head.sourceCodeLocation?.startTag?.endOffset ??
    elements(head)[0]?.sourceCodeLocation?.startOffset ??
    html.sourceCodeLocation?.startTag?.endOffset ??
    doc.childNodes.find(n => n.nodeName === "#documentType")?.sourceCodeLocation?.endOffset ??
    (raw.startsWith("\uFEFF") ? 1 : 0);
  return { html, data, insertion: { raw, at } };
}

export function readHtmlHeader(file: string, fs: VirtualFS) {
  const { data, insertion } = parseSlideHtml(file, fs);
  return { data, insertion };
}

export function readHtml(file: string, fs: VirtualFS) {
  const { html, data } = parseSlideHtml(file, fs);
  const pages = [],
    ids = new Set<string>(),
    inputs = new Set([file]);
  const styles: string[] = [];
  const links = new Map<string, HtmlOrigin>();
  const localPath = (value: string) => {
    const path = fs.resolve(fs.dirname(file), value);
    const local = inputFile(path, () => {
      // files のディレクトリはホスト上に存在するとは限らない。
      const target = fs.realpath(path);
      const dir = fs.dirname(file);
      return relative(fs.identity(path).target === `files:${path}` ? dir : fs.realpath(dir), target);
    });
    if (isAbsolute(local) || local === ".." || local.startsWith(".." + sep))
      throw new KumuError(`${file}: Keep assets inside the HTML directory.`);
    inputs.add(path);
    return path;
  };
  const checkCss = (css: string) => {
    if (/@import|@font-face|url\s*\(|image-set\s*\(/i.test(css))
      throw new KumuError(`${file}: Use local img elements and theme fonts instead of CSS resource URLs.`);
  };
  if (typeof data.refs === "string") {
    if (!/\.json$/i.test(data.refs) || /^(?:[a-z][a-z0-9+.-]*:|[/\\])/i.test(data.refs))
      throw new KumuError(`${file}: Set kumu-refs to a relative local JSON ledger path.`);
    localPath(data.refs);
  }
  const ledger = loadReferences(data, fs.dirname(file), fs, null);
  const attrs = [html, elements(html).find(e => e.tagName === "body")!].map(el =>
    Object.fromEntries(
      el.attrs.map(({ name, value }) => {
        if (!["id", "class", "style", "lang"].includes(name))
          throw new KumuError(`${file}: Unsupported ${name} on <${el.tagName}>. Use id, class, style or lang.`);
        if (name === "style") checkCss(value);
        return [name, value];
      }),
    ),
  );
  for (const container of elements(html)) {
    for (const child of container.childNodes) {
      if ("value" in child && child.value.trim()) throw new KumuError(`${file}: Put all visible text inside a slide.`);
      if (!("tagName" in child)) continue;
      if (child.tagName === "style" || child.tagName === "link") {
        let css: string;
        if (child.tagName === "link") {
          const href = attr(child, "href");
          if (
            attr(child, "rel")?.toLowerCase() !== "stylesheet" ||
            !href ||
            !/\.css$/i.test(href) ||
            /^(?:[a-z][a-z0-9+.-]*:|[/\\])|[?#]/i.test(href) ||
            attr(child, "disabled") !== undefined
          )
            throw new KumuError(`${file}: Use <link rel="stylesheet" href="theme.css"> with a relative local CSS file.`);
          css = utf8(localPath(href), fs).replace(/^\uFEFF/, "");
        } else css = plain(child);
        if (attr(child, "media")) throw new KumuError(`${file}: Remove the media attribute and use unconditional CSS rules.`);
        checkCss(css);
        styles.push(css);
        continue;
      }
      if (child.tagName === "title" || (child.tagName === "meta" && attr(child, "http-equiv") === undefined)) continue;
      const id = attr(child, "id");
      if (
        child.tagName !== "section" ||
        attr(child, "data-slide") === undefined ||
        !id ||
        !/^[\w.-]+$/.test(id) ||
        Object.hasOwn(Object.prototype, id)
      )
        throw new KumuError(`${file}: Expected <section data-slide id="page-name"> with a unique ID.`);
      const origins: HtmlOrigin[] = [],
        named = new Map<string, number>();
      const idsText = attr(child, "data-facts");
      if (idsText !== undefined && !ledger.scope) throw new KumuError(`${file}: Set <meta name="kumu-refs" content="refs.json"> before using data-facts.`);
      const factIds = idsText?.trim().split(/\s+/);
      if (factIds && (!idsText?.trim() || new Set(factIds).size !== factIds.length))
        throw new KumuError(`${file}: Use distinct space-separated fact IDs in data-facts on slide "${id}".`);
      const { meta: reference } = resolveReferences({ factIds }, ledger);
      const notes = takeNotes(child);
      let title: string | null = null;
      function visit(el: Element) {
        const loc = el.sourceCodeLocation;
        const origin: HtmlOrigin = { file, line: loc?.startLine ?? 1, range: [loc?.startOffset ?? 0, loc?.endOffset ?? 0] };
        const error = (msg: string) => new KumuError(`${file}:${origin.line}: ${msg}`, origin);
        const tags = el.namespaceURI === "http://www.w3.org/2000/svg" ? svgTags : allowed;
        if (!tags.has(el.tagName) || (el !== child && attr(el, "data-slide") !== undefined))
          throw error(`Unsupported <${el.tagName}>. Use static slide content.`);
        if (el.tagName === "h1" || el.tagName === "h2") title ??= plain(el);
        const key = attr(el, "id");
        if (key !== undefined) {
          if (!key || ids.has(key)) throw error(`Use a unique nonempty ID. Received "${key}".`);
          ids.add(key);
          named.set(key, origins.length);
        }
        for (const a of el.attrs) {
          if (a.name === "data-arrow" && (el.parentNode !== child || el.tagName !== "div" || elements(el).length || plain(el).trim()))
            throw error('Use an empty <div data-arrow="fromId toId"></div> directly inside the slide.');
          if (a.name === "data-facts" && el !== child) throw error("Put data-facts on the slide section.");
          if (/^on|^data-kumu-index$|^srcset$|^is$/i.test(a.name)) throw error(`Remove unsupported attribute ${a.name}.`);
          if (a.name === "style") checkCss(a.value);
          if (a.name === "href" && a.value.startsWith("#")) links.set(a.value.slice(1), origin);
          if (a.name === "href" && (el.tagName !== "a" || !/^(https?:\/\/|mailto:|#)[^\s]+$/i.test(a.value)))
            throw error("Use an HTTPS, HTTP, mailto or #slide link.");
        }
        const icon = attr(el, "data-icon");
        if (icon !== undefined) {
          if (el.tagName !== "img" || attr(el, "src") !== undefined || !isIconifyName(icon))
            throw error('Use <img data-icon="tabler:database"> with an Iconify set:name and no src.');
        } else if (el.tagName === "img") {
          const src = el.attrs.find(a => a.name === "src");
          if (!src || !/\.(png|jpe?g)$/i.test(src.value) || /^(?:[a-z]+:|\/)/i.test(src.value))
            throw error("Use a relative local PNG or JPEG path.");
          const path = localPath(src.value);
          const data = inputFile(path, () => fs.readBytes(path));
          const format = /png$/i.test(path) ? "png" : "jpeg";
          if (!imageSize(data, { allow: [format] })) throw error("Invalid " + format + " image: " + src.value);
          src.value = "data:image/" + format + ";base64," + Buffer.from(data).toString("base64");
        }
        el.attrs.push({ name: "data-kumu-index", value: String(origins.push(origin) - 1) });
        for (const item of elements(el)) visit(item);
      }
      visit(child);
      if (reference) reference.origin = origins[0];
      child.attrs = child.attrs.filter(a => a.name !== "data-facts");
      pages.push({ id, title, named, origins, reference, fields: () => pageFields(child), markup: serializeOuter(child), notes: notes.map(plain).join("\n").trim() });
    }
  }
  if (!pages.length) throw new KumuError(`${file}: Add a <section data-slide id="page-name">.`);
  for (const [name, origin] of links)
    if (!pages.some(p => p.id === name)) throw new KumuError(`${file}:${origin.line}: Link target "#${name}" must name a slide.`, origin);
  return { data, ledger, pages, inputs: [...inputs], css: styles.join("\n"), attrs };
}

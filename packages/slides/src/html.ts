// デッキを 1 つの index.html にする（JSON、renderer と viewer の JS、書体、画像を埋め込む）。file:// で開いても、外のファイルもネットも読まない。
// スクリプトとスタイルはハッシュで CSP に載せるので、'unsafe-inline' なしで動く。
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { extname, join, resolve } from "node:path";
import { readFont } from "@kumu/core/font";
import { sfntTables, subsetTables, toWoff2 } from "@kumu/core/subset";
import { localDeck } from "./compile-deck.ts";
import { loadDeck, presentationOf, type DeckInput, type Loaded, type LoadOpts } from "./engine.ts";
import { esc, toSvg, type Presentation, type ResolveImage } from "./svg.ts";
import { fetchFonts, fontMetrics, type FontFile } from "./raster.ts";
import { breakLines } from "./breaks.ts";
import { lint, locate, type Diagnostic } from "./lint.ts";
import { deckFont } from "./theme.ts";
import { VIEWER_JS } from "./viewer.gen.ts";

const SUBSET = /^Noto (Sans|Serif)( |$)/;
const sha = (s: string): string => `'sha256-${createHash("sha256").update(s).digest("base64")}'`;

/** デッキの中の画像の参照（画像、動画、グラフ、ページの下地） */
function imageRefs(o: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(o)) for (const v of o) imageRefs(v, out);
  else if (o && typeof o === "object") {
    for (const [k, v] of Object.entries(o)) {
      if ((k === "contentUrl" || k === "sourceUrl") && typeof v === "string") out.add(v);
      else imageRefs(v, out);
    }
  }
  return out;
}

/** fonts はページで使う書体のファイル（fetchFonts の結果）。resolveImage は、画像の参照を data: の URL（か https の URL）にする。diagnostics は lint の結果（viewer がページごとに見せる） */
export function toHtml(deck: Presentation, opts: { fonts: FontFile[]; resolveImage?: ResolveImage; title?: string; diagnostics?: Diagnostic[] }): string {
  const images: Record<string, string> = {};
  for (const ref of imageRefs([deck.slides, deck.masters, deck.layouts])) {
    const u = opts.resolveImage?.(ref);
    if (u && /^(data:image\/|https?:\/\/)/i.test(u)) images[ref] = u;
  }
  const origins = new Set(Object.values(images).filter((u) => /^https?:/i.test(u)).map((u) => new URL(u).origin));
  // デッキの字（JSON の字はデッキの文字をすべて含む）と箇条書きの印だけを埋め込む。行は、ブラウザーがこの書体を測って決める（字形の番号と hmtx は変えないので、送り幅は元の TTF と同じ）
  const used = new Set([...JSON.stringify(deck), "●"]);
  const css = opts.fonts.map((f) => {
    // 字形を絞るのは、名前を保ったまま絞れると許諾を確かめた書体だけ（SIL OFL の予約名を名前に含まない Noto。Cascadia は「Cascadia Code」を予約する）。
    // ほかの書体は中身を変えずに WOFF2 にする（形式を変えるだけなら名前を保てる）。CFF の書体（OTTO）は glyf がないので、これも丸ごと。
    // shortcut: 許諾を確かめた書体は Noto だけ。ほかのテーマの書体を使うときは、その許諾を読んで SUBSET に足す
    const ts = (SUBSET.test(f.family) && subsetTables(f.data, used)) || sfntTables(f.data);
    const src = Buffer.from(toWoff2(ts)).toString("base64");
    return `@font-face{font-family:'${f.family.replace(/['\\]/g, "")}';font-weight:${f.weight};src:url(data:font/woff2;base64,${src}) format('woff2')}`;
  }).join("") + "html,body{margin:0;height:100%}#kumu-root{height:100%}";
  const js = VIEWER_JS.replace(/<\/script/gi, "<\\/script");
  const data = JSON.stringify({ deck, images, diagnostics: opts.diagnostics ?? [] }).replace(/</g, "\\u003c"); // </script> で JSON が切れないように
  const csp = [`default-src 'none'`, `script-src ${sha(js)}`, `style-src ${sha(css)}`, `font-src data:`, `img-src data: ${[...origins].join(" ")}`.trim()].join("; ");
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp.replace(/"/g, "&quot;")}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(opts.title ?? String(deck.title ?? "slides"))}</title>
<style>${css}</style></head>
<body><div id="kumu-root"></div>
<script type="application/json" id="kumu-data">${data}</script>
<script>${js}</script>
</body></html>
`;
}

const MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".svg": "image/svg+xml" };

/** 描くページの画像（手元の画像の @IMG<番号> か、localDeck の形ではそのパスと、URL）を data: の URL にする。URL は取ってくる（取れなければ描かない）。
 * 手元のファイルは images（組んだデッキの画像）にあるものだけを読む */
export async function imageResolver(p: Presentation, images: string[], files: LoadOpts["files"] = {}): Promise<ResolveImage> {
  const map = new Map<string, string>();
  const supplied = new Map(Object.entries(files).map(([path, data]) => [resolve(path), data]));
  await Promise.all([...imageRefs([p.slides, p.masters, p.layouts])].map(async (ref) => {
    const m = /^@IMG(\d+)$/.exec(ref);
    const f = m ? images[Number(m[1])] : images.includes(ref) ? ref : undefined;
    try {
      if (f) {
        const data = supplied.get(resolve(f)) ?? readFileSync(f);
        map.set(ref, `data:${MIME[extname(f).toLowerCase()] ?? "image/png"};base64,${Buffer.from(data).toString("base64")}`);
      } else if (/^https?:\/\//.test(ref)) {
        const r = await fetch(ref);
        if (r.ok) map.set(ref, `data:${r.headers.get("content-type")?.split(";")[0] ?? "image/png"};base64,${Buffer.from(await r.arrayBuffer()).toString("base64")}`);
      }
    } catch {
      // 取れない画像は描かない（svg が警告を出す）
    }
  }));
  return (u) => map.get(u) ?? null;
}

export const FONTS_DIR = join(homedir(), ".cache", "kumu", "fonts");

/** 本文の代替書体と、デッキが使う書体をそろえる（dir に置き、なければ Google Fonts から取る） */
export function deckFonts(dir: string, l: Loaded, p: Presentation, selection?: number[]): Promise<FontFile[]> {
  const used = new Set<string>();
  const n = p.slides?.length ?? 0;
  for (const page of selection ?? Array.from({ length: n }, (_, i) => i + 1)) {
    // 範囲外の番号は描画側がまとめて検証するので、書体を探す段階では読まない
    if (Number.isInteger(page) && page >= 1 && page <= n) toSvg(p, page - 1, { fonts: used });
  }
  return fetchFonts(dir, [...new Set([deckFont(l.pages), ...[...used].map((f) => f.slice(0, f.lastIndexOf(":")))])]);
}

/** デッキの書体を取り（dir になければ Google Fonts から）、Google に送る要求の行の切れ目に \v を入れる（breaks.ts）。取った書体を返す。
 * 書体を取れなければ止める（書体のファイルで決めた行でなければ、Google の行とそろわない） */
export async function fixLines(dir: string, l: Loaded): Promise<FontFile[]> {
  const fonts = await deckFonts(dir, l, presentationOf(l) as Presentation);
  breakLines(l, fontMetrics(fonts));
  return fonts;
}

/** JSON のページ（ファイルのパスか値）から、そのまま開ける index.html の中身を作る（組む・書体・画像・lint をまとめて行う）。
 * fontsDir は書体を置くフォルダ（既定 ~/.cache/kumu/fonts。なければ Google Fonts から取る） */
export async function htmlSlides(input: DeckInput, o: Partial<LoadOpts> & { fontsDir?: string; title?: string } = {}): Promise<string> {
  return htmlLoaded(await loadDeck(input, { ...o, copyright: o.copyright ?? "" }), o);
}

/** 組んだデッキ l の index.html の中身（serve は l.deck.readFiles を見張るので、組むのと分ける） */
export async function htmlLoaded(l: Loaded, o: Partial<LoadOpts> & { fontsDir?: string; title?: string } = {}): Promise<string> {
  const opts = { ...o, copyright: o.copyright ?? "" };
  // CLI の行（Google と同じ行）の切れ目に \v を入れて渡す。ブラウザーは \v で改行し、自分の字幅で収まらないときだけさらに折り返す
  const fonts = await fixLines(o.fontsDir ?? FONTS_DIR, l);
  const p0 = presentationOf(l) as Presentation;
  const metrics = fonts.map((f) => readFont(f.data, f.family, f.weight));
  const { presentation: p, diagnostics } = localDeck(l, locate(await lint(p0, { copyright: opts.copyright, metrics, warnings: l.deck.warnings, pageLayouts: l.deck.pageLayouts, layoutDefs: l.deck.layoutDefs, codeIds: l.deck.codeIds }), l.deck));
  return toHtml(p, { fonts, resolveImage: await imageResolver(p, l.deck.images, o.files), title: o.title ?? l.deck.name, diagnostics });
}

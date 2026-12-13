// 手元の行と Google の行を比べる差分テストの見本を作る（docs/compare.md の「差分テストの見本」）。
// 合わせ込みに使っていない文字の枠で、engine の折り返しが Google と同じかを確かめるためのもの。
// usage: bun packages/slides-google/tools/gen_corpus.ts --out <empty-output-dir> [--seed 1] [--pages 21]
//   --out に deck.json・pNN.json と、枠ごとの条件（frames.json）を書く。63 ページを 1 つのデッキにすると Google で組めなかった（docs/compare.md）
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { KumuError } from "@kumu/core/errors";
import { loadDeck, presentationOf } from "../src/prepare-deck.ts";
import { fetchFonts, fontMetrics } from "@kumu/render/raster";
import { Faces, TEXT_X, layoutParagraphs } from "@kumu/core/scene";
import { toTextParagraphs } from "../src/presentation/decode.ts";
import { INSET } from "@kumu/slides-core/layout/constants";
import { ACCENT_TEXT } from "@kumu/elements/palette";
import { specTextH } from "@kumu/slides-core/measure";
import { specMd } from "@kumu/elements/spec/md";

type Obj = Record<string, any>;
const ROOT = join(import.meta.dir, "../../..");
const { values } = parseArgs({ options: { seed: { type: "string", default: "1" }, pages: { type: "string", default: "21" }, out: { type: "string" } } });
if (!values.out) throw new KumuError("--out で空の出力先を指定する");
const OUT = join(ROOT, values.out!), PAGES = Number(values.pages), SEED = Number(values.seed);
mkdirSync(OUT, { recursive: true });
if (readdirSync(OUT).length) throw new KumuError(`出力先は空のフォルダを指定する: ${OUT}`);

// mulberry32。種が同じなら同じ見本になる
let s = SEED >>> 0;
const rand = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = <T,>(a: readonly T[]): T => a[Math.floor(rand() * a.length)]!;
const weighted = <T extends string>(w: Record<T, number>): T => { let r = rand() * Object.values<number>(w).reduce((a, b) => a + b, 0); for (const [k, v] of Object.entries<number>(w)) if ((r -= v) < 0) return k as T; return Object.keys(w)[0] as T; };

const EN = ["data", "platform", "pipeline", "Tableau", "AWS", "Azure", "warehouse", "streaming", "governance", "catalog", "lakehouse", "serverless", "query", "latency", "throughput", "dashboard", "notebook", "workspace", "cluster", "Unity", "Delta", "SQL", "API", "keep", "move", "build", "review", "the", "and", "of", "to", "with", "for", "every", "team", "cost", "model", "WAVE", "Spark", "Python", "jobs", "access", "region", "private", "network", "secure", "fast", "simple"];
const KATA = ["アプリケーション", "プラットフォーム", "データウェアハウス", "ストリーミング", "ガバナンス", "マテリアライズドビュー", "サーバーレス", "コンピューティング", "パイプライン", "ダッシュボード", "ワークスペース", "チェックポイント", "レイテンシー", "スループット", "カタログ", "クラスター", "ノートブック", "セキュリティ", "ネットワーク", "プライベートリンク", "オーケストレーション", "モニタリング"];
const JP = ["利用者の", "通信は", "社内の", "道だけを", "通り、", "データは", "自社の", "口座に", "残る。", "移行計画を", "来月までに", "決めて", "共有する。", "費用を", "半分に", "抑えながら、", "処理の", "速さを", "保つ。", "監査の", "記録を", "一か所に", "まとめる。", "権限は", "部署ごとに", "分けて", "管理する。", "夜間の", "集計を", "数分で", "終える。", "「本番環境」の", "設定を", "見直す（2 回目）。"];
const PART = ["の", "で", "を", "に", "と", "は", "から"];
const NUM = ["売上は前年比 +12.5 % で 3,200 万円", "応答は 99.9 % の月で 120 ms 以下", "2026 年 Q4 に 3 つの地域へ", "処理時間を 45 分から 6 分に", "1 日 8 億件のイベントを 0.2 秒で", "費用は月 ¥480,000（税別）"];

type Kind = "en" | "kata" | "jp" | "mixed" | "num" | "bold";
function token(kind: Kind): string {
  if (kind === "en") return pick(EN) + (rand() < 0.08 ? "," : "");
  if (kind === "kata") return pick(KATA) + (rand() < 0.3 ? pick(PART) : "");
  if (kind === "jp") return pick(JP);
  if (kind === "num") return pick(NUM) + pick(["、", "。", " ", "。"]);
  const t = rand() < 0.5 ? pick(EN) + " " + pick(PART) + " " : pick(KATA) + pick(PART);
  return kind === "bold" && rand() < 0.3 ? `**${t.trim()}** ` : t;
}
const joiner = (kind: Kind) => (kind === "en" ? " " : kind === "kata" ? (rand() < 0.5 ? "" : " ") : "");

// 1 ページは 4 列 × 4 段。枠は段の高さに収め、隣の枠と重ねない（重なる枠は compare --text が測れない）
const COLS = 4, ROWS = 4, FRAME_W = 12.1, FRAME_H = 4.75, SLOT_W = FRAME_W / COLS - 0.1, SLOT_H = FRAME_H / ROWS - 0.05;
const SIZES = [9, 10, 10, 11, 11, 12, 12, 12, 14, 14, 16, 18, 20, 24];
type Item = { type: "text"; text: string; x: number; y: number; w: number; fontSize: number; bold?: boolean; align?: string; lineSpacing?: number; backgroundColor?: string; mono?: boolean };
type Slot = { item: Item; kind: Kind; tokens: string[]; edge: boolean; delta?: number };

const pages: Slot[][] = [];
for (let p = 0; p < PAGES; p++) {
  const slots: Slot[] = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const kind = weighted<Kind>({ en: 20, kata: 15, jp: 25, mixed: 25, num: 10, bold: 5 });
    const size = pick(SIZES), w = Math.round((0.9 + rand() * (SLOT_W - 0.15 - 0.9)) * 1000) / 1000;
    const item: Item = { type: "text", text: "", x: Math.round((c * (SLOT_W + 0.1)) * 1000) / 1000, y: Math.round(r * (SLOT_H + 0.05) * 1000) / 1000, w, fontSize: size };
    if (rand() < 0.2) item.bold = true;
    const a = weighted({ left: 60, center: 25, right: 15 });
    if (a !== "left") item.align = a;
    if (rand() < 0.25) item.lineSpacing = pick([115, 120, 125, 150]);
    if (rand() < 0.5) item.backgroundColor = "PANEL";
    if (kind === "en" && rand() < 0.1) item.mono = true;
    // 段に入りそうな行数の分だけ語を足す（はみ出した分は下で削る）
    const lines = 1 + Math.floor(rand() * Math.max(1, Math.floor((SLOT_H * 72 - 14.4) / (size * 1.2 * (item.lineSpacing ?? 100) / 100))));
    const budget = lines * (w * 72 - 14.4), tokens: string[] = [];
    let est = 0;
    while (est < budget * (0.6 + rand() * 0.5)) { const t = token(kind); tokens.push(t + joiner(kind)); est += [...t].reduce((a, ch) => a + (ch.charCodeAt(0) < 0x2000 ? 0.55 : 1), 0) * size; }
    slots.push({ item, kind, tokens, edge: (kind === "en" || kind === "kata" || kind === "mixed") && rand() < 0.6 });
  }
  pages.push(slots);
}

const text = (sl: Slot) => sl.tokens.join("").trim();
const plain = (t: string) => t.replace(/\*\*/g, "").replace(/[\v\s]/g, "");
/** spec が決める枠の高さ（in）。spec/element-layout.ts の measure の text と同じ式 */
function specH(it: Item, t: string): number {
  const boxed = !!it.backgroundColor, inner = boxed && it.align !== "center" ? Math.max(it.fontSize / 72 - INSET, 0) : 0;
  const body = specTextH(specMd(t, ACCENT_TEXT), boxed ? it.w - 2 * INSET - 2 * inner : it.w, it.fontSize, it.lineSpacing ?? null, 0, it.mono ?? false, it.bold ?? false);
  return body + (boxed ? (2 * it.fontSize) / 72 + 0.1 : 0.02);
}
const fits = (sl: Slot) => specH(sl.item, text(sl)) <= SLOT_H;
/** 語を 1 つ削る。1 語でも収まらなければ字を小さくする */
function shrink(sl: Slot): boolean {
  if (sl.tokens.length > 1) sl.tokens.pop();
  else if (/\S\s+\S/.test(sl.tokens[0]!.trim())) sl.tokens[0] = sl.tokens[0]!.trim().replace(/\s+\S+$/, "");
  else if (sl.item.fontSize > 9) sl.item.fontSize = Math.max(...SIZES.filter((z) => z < sl.item.fontSize));
  else return false;
  return true;
}
for (const sl of pages.flat()) while (!fits(sl) && shrink(sl));
function write(): void {
  mkdirSync(OUT, { recursive: true });
  pages.forEach((slots, p) => {
    for (const sl of slots) sl.item.text = text(sl);
    writeFileSync(join(OUT, `p${String(p + 1).padStart(2, "0")}.json`), JSON.stringify({ apiVersion: "slides/v1", kind: "page", title: `差分テストの見本 ${p + 1}`, kicker: "corpus", body: [{ type: "frame", h: FRAME_H, items: slots.map((x) => x.item) }] }, null, 1) + "\n");
  });
  writeFileSync(join(OUT, "deck.json"), JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: `差分テストの見本（seed ${SEED}）｜Internal Only`, theme_name: "navy", authorNotes: [`packages/slides-google/tools/gen_corpus.ts --seed ${SEED} --pages ${PAGES} で作った。合わせ込み（tune-svg-google）には使わず、engine の折り返しが Google と同じかを確かめる控えの枠にする（docs/compare.md）`], pages: pages.map((_, p) => `p${String(p + 1).padStart(2, "0")}.json`) }, null, 1) + "\n");
}

const faces = new Faces(fontMetrics(await fetchFonts(join(ROOT, "tmp/fonts"), ["Noto Sans JP", "Noto Sans Mono", "Cascadia Mono"])));
const sig = (t: Obj, avail: number) => layoutParagraphs(faces, toTextParagraphs(t), avail).lines.map((l) => l.pieces.map((q) => q.text).join("")).join("|");
/** 行の切れ目が変わるまでの幅（pt）。負は狭めると、正は広げると変わる。range pt 以内で変わらなければ null */
function margin(t: Obj, avail: number, range = 3): number | null {
  const s0 = sig(t, avail);
  for (let k = 1; k * 0.05 <= range; k++) { const d = k * 0.05; if (sig(t, avail - d) !== s0) return -d; if (sig(t, avail + d) !== s0) return d; }
  return null;
}
type Built = { slot: Slot; el: Obj; avail: number; bottom: number };
async function build(): Promise<Built[][]> {
  let l;
  for (;;) {
    write();
    try { l = await loadDeck(join(OUT, "deck.json"), { copyright: "© Example", company: "Example", assetsDirs: [] }); break; }
    catch (e) {
      // 組む側は和文の文節で改行を入れて高さを決め直すので、specH より高くなる枠がある。その枠を削って組み直す
      const m = /p(\d+)\.json\.body\[0\]\.items\[(\d+)\]（text）: frame の外に出る/.exec(String((e as Error).message));
      if (!m || !shrink(pages[Number(m[1]) - 1]![Number(m[2])]!)) throw e;
    }
  }
  const pres = presentationOf(l) as Obj;
  const flat = (es: Obj[]): Obj[] => es.flatMap((e) => [e, ...flat(e.elementGroup?.children ?? [])]);
  return pages.map((slots, p) => {
    const els = flat(pres.slides[pres.slides.length - PAGES + p].pageElements).filter((e) => e.shape?.text);
    const used = new Set<Obj>();
    return slots.map((slot) => {
      // 同じ文字の枠も出現順に対応づけ、一度使った要素を別の枠に割り当てない
      const el = els.find((e) => !used.has(e) && plain(e.shape.text.textElements.map((x: Obj) => x.textRun?.content ?? "").join("")) === plain(slot.item.text));
      if (!el) throw new Error(`p${p + 1} の枠が見つからない: ${slot.item.text}`);
      used.add(el);
      const tf = el.transform, wpt = (el.size.width.magnitude * tf.scaleX) / 12700, top = (tf.translateY ?? 0) / 12700;
      const avail = wpt - 2 * TEXT_X;
      // 字が箱より高ければ、Google も手元も箱の下にはみ出して描く
      return { slot, el, avail, bottom: Math.max(top + (el.size.height.magnitude * tf.scaleY) / 12700, top + 7.2 + layoutParagraphs(faces, toTextParagraphs(el.shape.text), avail).height) };
    });
  });
}

// 段からはみ出す枠の語を削り、境目に寄せる枠の幅を一度だけ変え、収まるまで組み直す
let built = await build(), adjusted = false;
for (let round = 0; round < 12; round++) {
  let changed = false;
  // 段の下端（pt）は frame の上端 + 段の位置 + 段の高さ。frame の上端は 1 段目の枠のうち最も上のもの
  for (const row of built) {
    const tops = row.map((b) => (b.el.transform.translateY ?? 0) / 12700);
    const frameTop = Math.min(...tops.slice(0, COLS));
    row.forEach((b, i) => {
      const limit = frameTop + (Math.floor(i / COLS) * (SLOT_H + 0.05) + SLOT_H) * 72;
      if (b.bottom > limit + 0.01 && b.slot.tokens.length > 1) { b.slot.tokens.pop(); changed = true; }
    });
  }
  if (!changed && !adjusted) {
    for (const row of built) for (const b of row) {
      if (!b.slot.edge) continue;
      const d = margin(b.el.shape.text, b.avail, 40);
      if (d === null) continue;
      b.slot.delta = Math.round((rand() * 3 - 1.5) * 100) / 100; // 境目からの幅（pt）。負は engine が次の行へ送る側
      const w0 = b.slot.item.w, w = Math.round((w0 + (d + b.slot.delta) / 72) * 10000) / 10000;
      if (w <= SLOT_W && w > 0.5) b.slot.item.w = w;
      if (!fits(b.slot)) b.slot.item.w = w0;
    }
    adjusted = changed = true;
  }
  if (!changed) break;
  built = await build();
}

const frames = built.flatMap((row, p) => row.map((b) => ({
  // compare の枠の名前（page-svg.ts の frames の text）と同じ作り方
  page: p + 1, text: [...layoutParagraphs(faces, toTextParagraphs(b.el.shape.text), b.avail).lines.map((l) => l.pieces.map((q) => q.text).join("")).join(" ").trim()].slice(0, 20).join(""),
  kind: b.slot.kind, size: b.slot.item.fontSize, bold: !!b.slot.item.bold, align: b.slot.item.align ?? "left", spacing: b.slot.item.lineSpacing ?? 100, fill: !!b.slot.item.backgroundColor, mono: !!b.slot.item.mono,
  avail: Math.round(b.avail * 100) / 100, lines: layoutParagraphs(faces, toTextParagraphs(b.el.shape.text), b.avail).lines.length, margin: margin(b.el.shape.text, b.avail), edge: b.slot.edge && b.slot.delta !== undefined,
})));
writeFileSync(join(OUT, "frames.json"), JSON.stringify(frames, null, 1) + "\n");
const near = frames.filter((f) => f.margin !== null && Math.abs(f.margin) <= 1.5).length;
console.log(`${PAGES} ページ・${frames.length} 枠（境目から 1.5 pt 以内 ${near} 枠）→ ${OUT}`);

// ブラウザーで書体をそろえる既定の動き（webfonts.ts）と、書体があとから届いたときの描き直しを、Google Fonts の css2 と同じ形で答える手元のサーバーで見る（CSS の遅れ・失敗を作るため）。
import { expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { fetchFonts } from "@kumu/render/raster";

const ROOT = join(import.meta.dir, "../../.."), SRC = join(ROOT, "packages/render/src");
const CHROME = process.env.KUMU_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

type Lib = typeof import("@kumu/render/renderer") & typeof import("../src/viewer.ts") & Pick<typeof import("@kumu/render/webfonts"), "DomGlyphs">;

/** ページの中で動かす。A と B は別の URL から読んだライブラリの 2 つのコピー。log はサーバーが受けた CSS の要求 */
async function run(A: Lib, B: Lib, base: string): Promise<string> {
  const check = (ok: unknown, m: string): void => { if (!ok) throw new Error(m); };
  const control = (q: string): Promise<Response> => fetch(`/control?${q}`);
  const log = async (): Promise<string[]> => (await (await fetch("/log")).json()) as string[];
  // biome-ignore lint: ページの中で書き換える SceneDeck の見本
  const box = (text: string, style: { fontFamily: string; bold?: boolean }): any => ({ format: "kumu-scene/1", title: "", pageSize: { w: 960, h: 540 }, themeName: "t", font: "Noto Sans JP", mono: "Cascadia Mono",
    cornerRadius: 7.2, copyright: "", composer: "default", textLayout: "estimated", diagnostics: [], pages: [{ id: "p1", pageLayout: "page", footer: false, notes: "", nodes: [{ kind: "text", id: "t",
      rect: { x: 0, y: 0, w: 600, h: 100 }, valign: "TOP", lines: undefined, paragraphs: [{ align: "START", lineSpacing: 100, runs: [{ text, fontSize: 24, color: { hex: "000000" }, ...style }] }] }] }] });
  const links = (key: string) => Array.from(document.querySelectorAll<HTMLLinkElement>("link[data-kumu-font]")).filter((l) => l.dataset.kumuFont === key);
  // 描いた行の幅（ブラウザー）と、測って決めた行の幅（data-kumu-w）の差。代わりの書体で測っていれば大きくなる
  const drift = (root: Element) => Math.max(...Array.from(root.querySelectorAll<SVGTextElement>("text[data-kumu-w]")).map((t) => Math.abs(t.getComputedTextLength() - Number(t.dataset.kumuW))));
  const mount = (lib: Lib, root: HTMLElement, deck: Parameters<Lib["mountViewer"]>[1]["deck"], webFonts: string | boolean = base) => {
    const seen: ((ds: { rule: string; message: string }[]) => void)[] = [];
    const next = () => new Promise<{ rule: string; message: string }[]>((r) => seen.push(r));
    let first = next();
    const viewer = lib.mountViewer(root, { deck }, { renderer: lib.createRenderer({ webFonts }), onDiagnostics: (_p, ds) => seen.shift()?.(ds) });
    return { viewer, first: () => first, next: () => (first = next()) };
  };
  const roots = [0, 1].map(() => { const r = document.createElement("div"); r.style.height = "300px"; document.body.append(r); return r; });

  // 同時に起動した 2 つの viewer（別のコピー）。CSS を 2 秒遅らせても、<link> は 1 つだけ足し、どちらも書体が届いてから測る
  await control("delay=2000");
  const deck = box("Tableau バンバン (j 見本", { fontFamily: "Noto Sans JP" });
  const unopened = box("Private-Deck-Token-90731 未表示の情報", { fontFamily: "Noto Sans JP" });
  unopened.pages[0].id = "p2";
  unopened.pages[0].nodes[0].id = "t2";
  deck.pages.push(...unopened.pages);
  const a = mount(A, roots[0]!, deck), b = mount(B, roots[1]!, deck);
  const [da, db] = await Promise.all([a.first(), b.first()]);
  check(links("Noto Sans JP:400").length === 1, `<link> は 1 つ: ${links("Noto Sans JP:400").length}`);
  check((await log()).filter((l) => l.startsWith("Noto Sans JP:400")).length === 1, `CSS は 1 度だけ取る: ${await log()}`);
  const queries = (await (await fetch("/queries")).json()) as string[];
  check(queries.length === 1 && queries[0] === "family=Noto+Sans+JP%3Awght%40400", `未表示のページを含め、デッキの字を CSS の URL に送らない: ${JSON.stringify(queries)}`);
  check([...da, ...db].length === 0, `指摘なし: ${JSON.stringify([...da, ...db])}`);
  for (const r of roots) check(drift(r) < 0.05, `書体が届いてから測る（幅の差 ${drift(r)} pt）`);

  // 編集で字が増えても、同じ字の範囲の CSS を使って描き直す
  await control("delay=0");
  const more = a.next();
  a.viewer.update({ deck: box("Tableau バンバン (j 見本。新しい字", { fontFamily: "Noto Sans JP" }) });
  check((await more).length === 0, "増えた字の指摘なし");
  const ls = links("Noto Sans JP:400");
  check(ls.length === 1 && ls[0]!.dataset.kumuText === undefined, "字が増えても CSS を足さない");
  check((await log()).filter((l) => l === "Noto Sans JP:400 range").length === 1, "字の範囲の CSS は 1 度だけ取る");
  check(drift(roots[0]!) < 0.05, `足した字も書体で測る（幅の差 ${drift(roots[0]!)} pt）`);

  // ready を待たずに描くと見積もりの行で描いて指摘し、待てば書体の行で描き直す
  const bold = box("太字の見本 Tableau", { fontFamily: "Noto Sans JP", bold: true }), r = A.createRenderer({ webFonts: base });
  const draft = r.renderPage(bold, 0);
  check(draft.warnings.some((w) => w.includes("Rendered before font")), "ready の前は指摘する");
  // 取れなかったら 1 度だけ足し直し、それでも取れなければ理由を返す。次の ready でまた足し直す
  await control("fail=Noto Sans JP:700");
  const failed = await r.ready(bold);
  check(failed["Noto Sans JP:700"]?.includes("から取れなかった"), `取れなかった理由: ${JSON.stringify(failed)}`);
  check((await log()).filter((l) => l.startsWith("Noto Sans JP:700")).length === 2, "1 度だけ足し直す");
  await control("fail=");
  const again = await r.ready(bold);
  check(Object.keys(again).length === 0, `直ったら取れる: ${JSON.stringify(again)}`);
  check(links("Noto Sans JP:700").length === 1 && links("Noto Sans JP:700")[0]!.dataset.kumuState === "loaded", "足し直した <link> だけが残る");
  const drawn = r.renderPage(bold, 0);
  check(drawn.warnings.length === 0 && drawn.svg !== draft.svg, "書体の行で描き直す");

  const mono = box("echo hello", { fontFamily: "Cascadia Mono", bold: true });
  check(Object.keys(await r.ready(mono)).length === 0, "全行を強調したコードの書体をそろえる");
  check(r.renderPage(mono, 0).warnings.length === 0, "全行を強調したコードも ready のあとに見積もりへ戻らない");
  check(links("Cascadia Mono:400").length === 1 && links("Cascadia Mono:700").length === 0, "測るのと同じ太さだけをそろえる");

  // 正の kern が続く行（「バン」は +50）も、収めた行の字は枠からはみ出さない（行に収めるかを送り幅 + 正の kern で決める）
  const kana = box("バンパン".repeat(16) + " (j[j(j[j fVfY".repeat(4), { fontFamily: "Noto Sans JP" });
  await r.ready(kana);
  const host = document.createElement("div");
  host.innerHTML = r.renderPage(kana, 0).svg;
  (host.firstElementChild as SVGSVGElement).style.setProperty("text-spacing-trim", "space-all");
  document.body.append(host);
  const over = Math.max(...Array.from(host.querySelectorAll<SVGTextElement>("text[data-kumu-max]")).map((t) => t.getComputedTextLength() - Number(t.dataset.kumuMax)));
  check(host.querySelectorAll("text[data-kumu-max]").length > 2 && over <= 0.05, `正の kern の行が枠からはみ出さない（${over} pt）`);
  host.remove();

  // 和文の後ろでは省かれた正の kern が、折り返し後の行頭では戻る。候補の行の並びで測り直し、幅にも反映する
  for (const text of ["バンバン (jAAAA", "和文 (j[j fVfY".repeat(4)]) {
    const narrow = box(text, { fontFamily: "Noto Sans JP" });
    narrow.pages[0].nodes[0].rect.w = 43.58; // 左右 6.79 pt を除くと 30 pt
    await r.ready(narrow);
    const node = document.createElement("div");
    node.innerHTML = r.renderPage(narrow, 0).svg;
    (node.firstElementChild as SVGSVGElement).style.setProperty("text-spacing-trim", "space-all");
    document.body.append(node);
    const ts = Array.from(node.querySelectorAll<SVGTextElement>("text[data-kumu-max]"));
    check(ts.length > 2, "狭い枠で折り返す");
    for (const t of ts) {
      check(t.getComputedTextLength() <= Number(t.dataset.kumuMax) + 0.05, `改行後の並びでも収まる: ${t.textContent}`);
      check(Math.abs(t.getComputedTextLength() - Number(t.dataset.kumuW)) < 0.05, `確定した行の幅も測り直す: ${t.textContent}`);
    }
    node.remove();
  }

  // ページの @font-face の書体は取りに行かない。太さが足りなければ理由を返す
  const own = await r.ready(box("自前の書体", { fontFamily: "Test Face" })), thin = await r.ready(box("自前の書体", { fontFamily: "Test Face", bold: true }));
  check(Object.keys(own).length === 0, `ページの書体を使う: ${JSON.stringify(own)}`);
  check(thin["Test Face:700"]?.includes("太さ 700"), `太さが足りない: ${JSON.stringify(thin)}`);
  check(!(await log()).some((l) => l.startsWith("Test Face")), "ページの書体は取りに行かない");
  a.viewer.destroy();
  b.viewer.destroy();

  // ページの書体があとから届いたら、覚えた幅と SVG を捨てて、その書体の行で描き直す
  const late = document.createElement("div");
  late.style.height = "300px";
  document.body.append(late);
  const seen: (() => void)[] = [];
  const shown = () => new Promise<void>((r) => seen.push(r));
  let first = shown();
  const v = A.mountViewer(late, { deck: box("あとから届く書体 Tableau WAVE", { fontFamily: "Late Face" }) }, { renderer: A.createRenderer({ webFonts: false }), onDiagnostics: () => seen.shift()?.() });
  await first;
  const before = late.querySelector("svg[data-kumu-id]");
  first = shown();
  const face = new FontFace("Late Face", "url(/font/NotoSansJP-400.ttf)");
  (document.fonts as unknown as Set<FontFace>).add(face);
  await face.load();
  await first;
  check(late.querySelector("svg[data-kumu-id]") !== before, "書体が届いたら描き直す");
  check(drift(late) < 0.05, `届いた書体で測る（幅の差 ${drift(late)} pt）`);
  v.destroy();

  // 同じ書体の英字が読み込み済みでも、日本語の範囲の取得に失敗したら ready と viewer の両方で知らせる
  const latin = new FontFace("Subset Face", "url(/font/NotoSansJP-400.ttf)", { unicodeRange: "U+0000-00FF" });
  const cjk = new FontFace("Subset Face", "url(/font/missing.ttf)", { unicodeRange: "U+65E5" });
  (document.fonts as unknown as Set<FontFace>).add(latin);
  (document.fonts as unknown as Set<FontFace>).add(cjk);
  await latin.load();
  await cjk.load().catch(() => {});
  const subsetDeck = box("A日", { fontFamily: "Subset Face" });
  const subsetReason = await A.createRenderer({ webFonts: false }).ready(subsetDeck);
  check(Boolean(subsetReason["Subset Face:400"]), "別の Unicode 範囲があっても読み込み失敗を返す");
  const subsetViewer = mount(A, roots[0]!, subsetDeck, false);
  check((await subsetViewer.first()).some((d) => d.rule === "layout/font-missing"), "描く字の範囲の失敗を viewer も知らせる");
  subsetViewer.viewer.destroy();

  // 読み込み済みの face の数が同じでも、別の書体へ置き換えたら幅と SVG の世代を替える
  const face1 = new FontFace("Replace Face", "url(/font/NotoSansJP-400.ttf)");
  const face2 = new FontFace("Replace Face", "url(/font/NotoSansJP-700.ttf)");
  await Promise.all([face1.load(), face2.load()]);
  (document.fonts as unknown as Set<FontFace>).add(face1);
  const glyphs = new A.DomGlyphs();
  glyphs.ready.add("Replace Face:400");
  const beforeGeneration = glyphs.sync(), beforeWidth = glyphs.glyph("W", "Replace Face", 400)[1];
  const replacementRenderer = A.createRenderer({ webFonts: false }), replacementDeck = box("WAVE Tableau".repeat(8), { fontFamily: "Replace Face" });
  await replacementRenderer.ready(replacementDeck);
  const beforeReplacement = replacementRenderer.renderPage(replacementDeck, 0);
  (document.fonts as unknown as Set<FontFace>).delete(face1);
  (document.fonts as unknown as Set<FontFace>).add(face2);
  check(glyphs.sync() > beforeGeneration && glyphs.glyph("W", "Replace Face", 400)[1] !== beforeWidth, "face の同一性で幅を捨てる");
  await replacementRenderer.ready(replacementDeck);
  check(replacementRenderer.renderPage(replacementDeck, 0) !== beforeReplacement, "同じ数の face の置き換えで SVG も描き直す");
  const changed = glyphs.generation;
  face2.weight = "700";
  check(glyphs.sync() > changed, "同じ face の太さを替えても幅を捨てる");

  // CSS の後で load や ready が止まっても、準備全体の期限で代わりの書体を表示する。あとから届いた書体では描き直す
  const load = document.fonts.load.bind(document.fonts);
  document.fonts.load = (font, text) => font.includes("Wait Load") ? new Promise(() => {}) : font.includes("Wait Ready") ? Promise.resolve([]) : load(font, text);
  Object.defineProperty(document.fonts, "ready", { configurable: true, value: new Promise(() => {}) });
  const started = performance.now();
  const pending = ["Wait Load", "Wait Ready"].map((fontFamily, i) => mount(A, roots[i]!, box("書体を待つ Tableau", { fontFamily }), false));
  const timeoutDs = await Promise.all(pending.map((p) => p.first()));
  check(performance.now() - started < 10_500, "書体本体と ready の待ちは 10 秒以内");
  timeoutDs.forEach((ds, i) => {
    check(ds.some((d) => d.rule === "layout/font-missing" && d.message.includes("10 秒")), `期限切れの理由: ${JSON.stringify(ds)}`);
    check(roots[i]!.querySelector<SVGSVGElement>("svg[data-kumu-id]")!.style.visibility !== "hidden", "期限が過ぎたらページを見せる");
  });
  document.fonts.load = load;
  delete (document.fonts as unknown as { ready?: unknown }).ready;
  const recovered = pending[0]!.next(), recoveredFace = new FontFace("Wait Load", "url(/font/NotoSansJP-400.ttf)");
  (document.fonts as unknown as Set<FontFace>).add(recoveredFace);
  await recoveredFace.load();
  check((await recovered).every((d) => d.rule !== "layout/font-missing"), "期限の後に届いた書体で描き直す");
  pending.forEach((p) => p.viewer.destroy());
  document.documentElement.lang = "en";
  const blocked = mount(A, roots[0]!, box("Blocked", { fontFamily: "Blocked Face" }), true);
  const report = await blocked.first();
  check(report.some((d) => d.rule === "layout/font-missing" && ["CSP", "fonts.googleapis.com", "fonts.gstatic.com", "@font-face", "webFonts: false"].every((s) => d.message.includes(s))), `英語でも CSP の対処方法を示す: ${JSON.stringify(report)}`);
  blocked.viewer.destroy();
  const weight = await r.ready(box("Bold", { fontFamily: "Test Face", bold: true }));
  check(weight["Test Face:700"]?.includes("weight 700"), "英語でも足りない太さを示す");
  return "pass";
}

test.skipIf(!existsSync(CHROME))("書体をそろえる: 同時に起動した viewer で <link> を分け合い、CSS の遅れ・失敗・字の追加・ページの書体を扱う", async () => {
  const fonts = await fetchFonts(join(ROOT, "tmp/fonts"), ["Noto Sans JP", "Cascadia Mono"]);
  const file = Object.fromEntries(fonts.map((f) => [`${f.family.replace(/ /g, "")}-${f.weight}.ttf`, f.data]));
  const entry = join(mkdtempSync(join(tmpdir(), "kumu-webfonts-")), "entry.ts");
  writeFileSync(entry, `export { createRenderer } from ${JSON.stringify(join(SRC, "renderer.ts"))};\nexport { mountViewer } from ${JSON.stringify(join(import.meta.dir, "../src/viewer.ts"))};\nexport { DomGlyphs } from ${JSON.stringify(join(SRC, "webfonts.ts"))};\n`);
  const r = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm" });
  if (!r.success) throw new Error(r.logs.map(String).join("\n"));
  const lib = await r.outputs[0]!.text();
  let delay = 0, fail = "";
  const log: string[] = [], queries: string[] = [];
  const page = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="style-src 'self' 'unsafe-inline'"><style>@font-face{font-family:'Test Face';font-weight:400;src:url(/font/NotoSansJP-400.ttf)}</style><script type="module">
import * as A from "/a/lib.js";
import * as B from "/b/lib.js";
const out = document.createElement("pre"); out.id = "result";
(${run.toString()})(A, B, location.origin + "/css2").then((r) => { out.textContent = r; }, (e) => { out.textContent = String(e); }).finally(() => document.body.append(out));
</script>`;
  const server = Bun.serve({ port: 0, async fetch(req) {
    const u = new URL(req.url), q = u.searchParams;
    if (u.pathname === "/") return new Response(page, { headers: { "content-type": "text/html" } });
    if (u.pathname === "/a/lib.js" || u.pathname === "/b/lib.js") return new Response(lib, { headers: { "content-type": "text/javascript" } });
    if (u.pathname === "/control") { if (q.has("delay")) delay = Number(q.get("delay")); if (q.has("fail")) fail = q.get("fail")!; return new Response("ok"); }
    if (u.pathname === "/log") return Response.json(log);
    if (u.pathname === "/queries") return Response.json(queries);
    if (u.pathname.startsWith("/font/") && file[u.pathname.slice(6)]) return new Response(Buffer.from(file[u.pathname.slice(6)]!));
    if (u.pathname === "/css2") {
      const [fam, w] = q.get("family")!.split(":wght@") as [string, string];
      log.push(`${fam}:${w} ${q.has("text") ? "text" : "range"}`);
      queries.push(q.toString());
      if (delay) await Bun.sleep(delay);
      if (fail === `${fam}:${w}`) return new Response("", { status: 500 });
      return new Response(`@font-face{font-family:'${fam}';font-weight:${w};src:url(/font/${fam.replace(/ /g, "")}-${w}.ttf)}`, { headers: { "content-type": "text/css" } });
    }
    return new Response("", { status: 404 });
  } });
  const dir = mkdtempSync(join(tmpdir(), "kumu-webfonts-chrome-"));
  try {
    const { stdout } = await promisify(execFile)(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${join(dir, "profile")}`,
      "--virtual-time-budget=60000", "--dump-dom", `http://127.0.0.1:${server.port}/`], { timeout: 120_000, maxBuffer: 8 << 20 });
    expect(/<pre id="result">([^]*?)<\/pre>/.exec(stdout)?.[1] ?? stdout.slice(-2000)).toBe("pass");
  } finally {
    server.stop(true);
    rmSync(dir, { recursive: true, force: true });
  }
}, 180_000);

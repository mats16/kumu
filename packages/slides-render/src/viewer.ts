// 組んだデッキ（kumu/compile か CLI の結果）を描いて並べて見せる（ページ送り、画面に合わせた拡大縮小、全画面、ノート）。配置は決めない。操作は表示領域の左下に重ね、ホバーのとき（タッチでは中央を叩いたとき）だけ見せる。
// kumu/viewer の入口。描くのに要るものはここから出し、組む部品（engine・spec・theme）は読まない（見せるだけのページが軽く済む。browser.test.ts が見る）。
// 厳しい CSP（script-src 'self'）で動くように、eval も new Function もインラインのハンドラーも使わない。見た目は CSSOM（el.style）で書き、style 属性の文字列を書かない。
import { assertSceneFormat, SCENE_FORMAT, type SceneDeck, type SceneDiagnostic, type SceneSuppressedDiagnostic } from "@kumu/core/scene";
import { createRenderer, type RenderedPage, type Renderer, type RendererOptions } from "./renderer.ts";
import { missingFonts } from "./webfonts.ts";

export { assertSceneFormat, createRenderer, missingFonts, SCENE_FORMAT };
export type { RenderedPage, Renderer, RendererOptions, ResolveIcon, ResolveImage } from "./renderer.ts";
export type { SceneDeck, SceneDiagnostic, SceneSuppressedDiagnostic };
export type Diagnostic = SceneDiagnostic;

/** 見せるデッキのデータ。`kumu html` の index.html が埋め込む JSON と、`kumu live` が送るものと同じ形 */
export type ViewerInput = {
  deck: SceneDeck;
  /** 画像の参照 → data: URL か https: URL（`kumu html` と同じ）。ない画像は描かずに警告にする */
  images?: Record<string, string>;
  diagnostics?: SceneDiagnostic[];
  suppressed?: SceneSuppressedDiagnostic[];
  /** false なら Google Fonts に繋がず、ページの @font-face だけを使う（`kumu html` は書体を埋め込むので false） */
  webFonts?: boolean;
};

export type ViewerOptions = {
  /** 渡すと images・webFonts の代わりにこれで描く（画像が変わっても作り直さない） */
  renderer?: Renderer;
  start?: number;
  onDiagnostics?: (page: number, ds: SceneDiagnostic[]) => void;
  onPage?: (index: number, count: number) => void;
};

export type Viewer = {
  show(i: number): void; next(): void; prev(): void;
  /** 直したデッキを描き直す（中身の変わらない SVG は差し替えない）。点検の欄も替える。画像が変われば描く部品を作り直す */
  update(input: ViewerInput): void;
  readonly page: number; destroy(): void;
};

const OVER_PT = 0.5; // ブラウザーが描いた行が、行に使える幅をこれより超えたら知らせる（測りの丸めは 0.05 pt 未満。docs/rendering.md）

function el<K extends keyof HTMLElementTagNameMap>(tag: K, css: Partial<CSSStyleDeclaration> = {}, text = ""): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  Object.assign(e.style, css);
  if (text) e.textContent = text;
  return e;
}

/** root の中にビューアーを作る。renderer を省くと input の images・webFonts で createRenderer() を作って描く（書体はページの @font-face か、なければ Google Fonts から取る）。diagnostics は lint の結果（CLI と同じデータ）。
 * 書体がそろうまではページを見せない（代わりの書体の幅で行を決めない）。書体があとから届いたら描き直す。
 * onDiagnostics は、ページを見せて書体を読み終えたあとに、そのページを描いて分かった指摘（layout/render-warning・layout/font-missing・layout/width-drift）を受け取る。
 * onPage は、見せるページ（page と同じ 0 からの番号）か全ページ数が変わるたびに受け取る（開いたとき、操作・show・#p12・update のあと。count 0 は空のデッキ） */
export function mountViewer(root: HTMLElement, input: ViewerInput, o: ViewerOptions = {}): Viewer {
  assertSceneFormat(input.deck);
  let cur = input.deck, page = 0, notesOpen = false, checksOpen = false, diagnostics = input.diagnostics ?? [], suppressed = input.suppressed ?? [], drawn = input;
  // renderer のキャッシュのキーは画像の中身を含まないので、画像が替われば作り直す（同じ参照のまま中身だけ替わると古い SVG が返る）
  const own = (i: ViewerInput): Renderer => createRenderer({ resolveImage: (u) => i.images?.[u] ?? null, ...(i.webFonts === undefined ? {} : { webFonts: i.webFonts }) });
  let renderer = o.renderer ?? own(input);
  let fonts = renderer.ready(cur).catch((): Record<string, string> => ({}));

  Object.assign(root.style, { display: "flex", flexDirection: "column", background: "#202124", color: "#e8eaed", font: "13px system-ui, sans-serif", height: "100%", outline: "none" });
  root.tabIndex = 0;
  // 100cqw・100cqh（stage の中身の幅・高さ）で、ページの比のまま stage に収まる大きさにする
  const stage = el("div", { flex: "1", minHeight: "0", display: "flex", alignItems: "center", justifyContent: "center", padding: "12px", position: "relative", containerType: "size" });
  const frame = el("div", { position: "relative", maxWidth: "100%", maxHeight: "100%" });
  const pages = el("div", { position: "absolute", inset: "0", overflow: "hidden" }); // ページだけを切り、上に開くメニューや色の窓は切らない
  const mark = el("div", { position: "absolute", top: "16px", right: "16px", background: "#d93025", color: "#fff", padding: "2px 8px", borderRadius: "4px", display: "none" });
  const notes = el("aside", { display: "none", maxHeight: "30%", overflow: "auto", padding: "8px 16px", background: "#2d2e30", whiteSpace: "pre-wrap" });
  const checks = el("aside", { display: "none", maxHeight: "30%", overflow: "auto", padding: "8px 16px", background: "#2d2e30", whiteSpace: "pre-wrap" });
  const toggleNotes = (): void => { notesOpen = !notesOpen; notes.style.display = notesOpen ? "block" : "none"; };
  const toggleChecks = (): void => { checksOpen = !checksOpen; checks.style.display = checksOpen ? "block" : "none"; };
  // 全画面の許可や API のない埋め込みでは、項目を出さず F も取らない
  const canFull = document.fullscreenEnabled === true && typeof root.requestFullscreen === "function";
  const fullscreen = (): void => void (document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen()).catch(() => {}); // ユーザーの操作なしの要求などは断られる

  // 操作パネル（Google Slides の発表者の画面の左下と同じ形）。マウスがパネルの上にあるときと、キーボードでパネルに来たときだけ見せる。
  // 置くのはページでなく表示領域（stage）の左下（縦長の画面でページの下に浮かせない）。大きさはページの幅に合わせる（--u はページの幅 1000 px で 0.6 px。小さく埋め込んでも押せるよう 0.4 px より小さくしない）
  const u = (n: number): string => `calc(${n} * var(--u))`;
  const ui = el("div", { position: "absolute", left: u(16), bottom: u(16), opacity: "0", pointerEvents: "none", transition: "opacity .15s", color: "#3c4043", font: "14px system-ui, sans-serif" });
  ui.style.setProperty("--u", "max(.4px, .06cqw)"); // ページがないとき（paint が呼ばれない）の大きさ
  const pill = el("div", { display: "flex", alignItems: "center", gap: u(4), height: u(48), padding: `0 ${u(6)}`, background: "#fff", borderRadius: u(24), boxShadow: "0 1px 3px rgba(60,64,67,.3), 0 4px 8px 3px rgba(60,64,67,.15)" });
  const menu = el("div", { display: "none", position: "absolute", left: "0", bottom: u(56), padding: `${u(8)} 0`, background: "#fff", borderRadius: u(8), boxShadow: "0 1px 3px rgba(60,64,67,.3), 0 4px 8px 3px rgba(60,64,67,.15)", font: `max(11px, ${u(14)}) system-ui, sans-serif` }); // 字は読めるよう 11 px より小さくしない
  menu.setAttribute("role", "menu");
  const lit = (b: HTMLElement): void => { // CSSOM では :hover を書けないので、ポインターの出入りで色を付ける
    b.addEventListener("pointerenter", () => { b.style.background = "#f1f3f4"; });
    b.addEventListener("pointerleave", () => { b.style.background = "transparent"; });
  };
  const icon = (d: string, fill: boolean): SVGSVGElement => {
    const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg"), path = document.createElementNS(NS, "path");
    svg.setAttribute("viewBox", "0 0 24 24");
    Object.assign(svg.style, { width: u(24), height: u(24) });
    path.setAttribute("d", d);
    path.setAttribute("fill", fill ? "currentColor" : "none");
    if (!fill) { path.setAttribute("stroke", "currentColor"); path.setAttribute("stroke-width", "2"); path.setAttribute("stroke-linecap", "round"); path.setAttribute("stroke-linejoin", "round"); }
    svg.append(path);
    return svg;
  };
  const iconBtn = (d: string, fill: boolean, label: string, fn: () => void): HTMLButtonElement => {
    const b = el("button", { display: "flex", alignItems: "center", justifyContent: "center", width: u(40), height: u(40), padding: "0", border: "0", borderRadius: u(20), background: "transparent", color: "inherit", cursor: "pointer" });
    b.type = "button";
    b.title = label;
    b.setAttribute("aria-label", label);
    b.append(icon(d, fill));
    b.addEventListener("click", fn);
    lit(b);
    return b;
  };
  const num = el("input", { width: u(44), height: u(36), padding: "0", border: "0", borderRadius: u(18), background: "#f1f3f4", color: "#202124", font: `500 ${u(18)} system-ui, sans-serif`, textAlign: "center" });
  num.inputMode = "numeric";
  num.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { const k = Number(num.value); if (Number.isInteger(k) && k >= 1) show(k - 1); else num.value = String(page + 1); num.select(); }
    else if (e.key === "Escape") { num.value = String(page + 1); root.focus(); }
  });
  num.addEventListener("blur", () => { num.value = String(page + 1); });
  // 項目は Google のメニューと同じく、アイコン・名前・キーを並べる（大きさは menu の字の大きさ em に合わせる）
  const item = (d: string, text: string, key: string, fn: () => void): [HTMLButtonElement, HTMLSpanElement] => {
    const b = el("button", { display: "flex", alignItems: "center", gap: "1em", width: "100%", padding: ".55em 1.15em", border: "0", background: "transparent", color: "inherit", font: "inherit", textAlign: "left", cursor: "pointer", whiteSpace: "nowrap" });
    b.type = "button";
    b.setAttribute("role", "menuitem");
    const ic = icon(d, false), label = el("span", { flex: "1" }, text);
    Object.assign(ic.style, { width: "1.4em", height: "1.4em", flex: "none", color: "#444746" });
    b.append(ic, label, el("span", { marginLeft: "1.7em", color: "#5f6368" }, key));
    b.addEventListener("click", () => { fn(); setMenu(false); });
    lit(b);
    return [b, label];
  };
  const [notesItem] = item("M5 7h14M5 12h14M5 17h9", "ノート", "N", toggleNotes);
  const [laserItem, laserLabel] = item("M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v2M12 19v2M3 12h2M19 12h2", "レーザーポインター", "L", () => setMode("laser"));
  const [penItem, penLabel] = item("M4 20l1-4L16 5l3 3L8 19zM14 7l3 3", "ペンで書く", "Shift+L", () => setMode("pen"));
  const [eraseItem] = item("M4 20h16M7 16l9-9 4 4-7 7H9z", "書いた線を消す", "E", clearStrokes);
  const [checkItem, checkLabel] = item("M5 12l4 4 10-10", "点検", "C", toggleChecks);
  const [fullItem] = item("M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5", "全画面", "F", fullscreen);
  menu.append(notesItem, laserItem, penItem, eraseItem, el("div", { height: "1px", margin: ".4em 0", background: "#dadce0" }), checkItem, ...(canFull ? [fullItem] : []));
  const more = iconBtn("M12 6.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zm0 7a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zm0 7a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z", true, "そのほかの操作", () => setMenu(!menuOpen));
  more.removeAttribute("title"); // 開いたメニューに説明の吹き出しが重なる
  more.setAttribute("aria-haspopup", "menu");
  // ペンの間は Google と同じく、パネルにペン（今の色の帯つき）と消しゴムを出す。ペンを押すと色を選ぶ
  const COLORS: [string, string][] = [["#ea4335", "赤"], ["#000000", "黒"], ["#4285f4", "青"], ["#34a853", "緑"]];
  let penColor = COLORS[0]![0], palOpen = false;
  const penBtn = iconBtn("M4 20l1-4L16 5l3 3L8 19zM14 7l3 3", false, "ペンの色", () => setPalette(!palOpen));
  const bar = el("span", { position: "absolute", left: u(11), right: u(11), bottom: u(5), height: u(3), borderRadius: u(1.5) });
  penBtn.style.position = "relative";
  penBtn.append(bar);
  const eraseBtn = iconBtn("M4 20h16M7 16l9-9 4 4-7 7H9z", false, "書いた線を消す（E）", clearStrokes);
  penBtn.style.display = eraseBtn.style.display = "none";
  const palette = el("div", { display: "none", position: "absolute", bottom: u(56), padding: u(16), background: "#fff", borderRadius: u(12), boxShadow: "0 1px 3px rgba(60,64,67,.3), 0 4px 8px 3px rgba(60,64,67,.15)" });
  const swatches = el("div", { display: "flex", gap: u(16), marginBottom: u(16) });
  const marks = COLORS.map(([c, name]) => {
    const b = el("button", { display: "flex", alignItems: "center", justifyContent: "center", width: u(32), height: u(32), padding: "0", border: "0", borderRadius: "50%", background: c, color: "#fff", cursor: "pointer" });
    b.type = "button";
    b.setAttribute("aria-label", `ペンの色: ${name}`);
    const check = icon("M6 12l4 4 8-8", false);
    Object.assign(check.style, { width: u(20), height: u(20) });
    b.append(check);
    b.addEventListener("click", () => { penColor = c; setPalette(false); });
    swatches.append(b);
    return { b, check, c };
  });
  const penOff = el("button", { display: "block", width: "100%", padding: `${u(6)} ${u(16)}`, border: "1px solid #c4c7c5", borderRadius: u(18), background: "transparent", color: "#0b57d0", font: `500 max(11px, ${u(14)}) system-ui, sans-serif`, cursor: "pointer", whiteSpace: "nowrap" }, "ペンを止める");
  penOff.type = "button";
  penOff.addEventListener("click", () => setMode("pen"));
  palette.append(swatches, penOff);
  function setPalette(open: boolean): void {
    const restore = !open && palette.contains(document.activeElement);
    if (open) { palette.style.left = `${penBtn.offsetLeft}px`; setMenu(false); }
    palOpen = open;
    for (const m of marks) { m.check.style.visibility = m.c === penColor ? "visible" : "hidden"; m.b.setAttribute("aria-pressed", String(m.c === penColor)); }
    bar.style.background = penColor;
    penBtn.setAttribute("aria-expanded", String(open));
    sync();
    if (open) marks.find((m) => m.c === penColor)!.b.focus();
    else if (restore) (mode === "pen" ? penBtn : root).focus();
  }
  pill.append(iconBtn("M14.5 6.5 9 12l5.5 5.5", false, "前のページ（←）", () => show(page - 1)), num, iconBtn("M9.5 6.5 15 12l-5.5 5.5", false, "次のページ（→）", () => show(page + 1)), penBtn, eraseBtn, more);

  // レーザーポインターとペン。ページの座標（viewBox）で描くので、窓の大きさが変わっても線がずれない。書いた線はページを替えると消す（Google と同じ）
  const NS = "http://www.w3.org/2000/svg";
  const ink = document.createElementNS(NS, "svg"), strokes = document.createElementNS(NS, "g"), laser = document.createElementNS(NS, "g");
  Object.assign(ink.style, { position: "absolute", inset: "0", width: "100%", height: "100%", pointerEvents: "none", touchAction: "none" });
  ink.setAttribute("preserveAspectRatio", "none");
  const glow = document.createElementNS(NS, "circle"), dot = document.createElementNS(NS, "circle");
  glow.setAttribute("fill", "rgba(234,67,53,.35)");
  dot.setAttribute("fill", "#ea4335");
  laser.append(glow, dot);
  laser.style.display = "none";
  ink.append(strokes, laser);
  let W = 960, H = 540, mode: "" | "laser" | "pen" = "", line: SVGPolylineElement | null = null;
  function clearStrokes(): void { line = null; strokes.replaceChildren(); }
  const at = (e: PointerEvent): string => { const b = ink.getBoundingClientRect(); return `${((e.clientX - b.left) / b.width * W).toFixed(1)},${((e.clientY - b.top) / b.height * H).toFixed(1)}`; };
  ink.addEventListener("pointerdown", (e) => {
    if (mode !== "pen") return;
    ink.setPointerCapture(e.pointerId);
    line = document.createElementNS(NS, "polyline");
    for (const [k, v] of Object.entries({ fill: "none", stroke: penColor, "stroke-width": String(W * 0.004), "stroke-linecap": "round", "stroke-linejoin": "round", points: at(e) })) line.setAttribute(k, v);
    strokes.append(line);
  });
  ink.addEventListener("pointermove", (e) => {
    if (mode === "laser") { laser.style.display = ""; laser.setAttribute("transform", `translate(${at(e).replace(",", " ")})`); }
    else if (line) line.setAttribute("points", `${line.getAttribute("points")} ${at(e)}`);
  });
  ink.addEventListener("pointerup", () => { line = null; });
  ink.addEventListener("pointercancel", () => { line = null; });
  ink.addEventListener("pointerleave", () => { laser.style.display = "none"; });
  /** 同じものを選ぶと止める */
  function setMode(m: "laser" | "pen"): void {
    const penFocused = document.activeElement === penBtn || document.activeElement === eraseBtn;
    mode = mode === m ? "" : m;
    line = null;
    ink.style.pointerEvents = mode ? "auto" : "none";
    ink.style.cursor = mode === "laser" ? "none" : mode === "pen" ? "crosshair" : "";
    laser.style.display = "none";
    laserLabel.textContent = mode === "laser" ? "レーザーポインターを止める" : "レーザーポインター";
    penLabel.textContent = mode === "pen" ? "ペンを止める" : "ペンで書く";
    penBtn.style.display = eraseBtn.style.display = mode === "pen" ? "flex" : "none";
    setPalette(false);
    if (penFocused && mode !== "pen") root.focus();
  }
  ui.append(pill, menu, palette);

  let hover = false, focused = false, menuOpen = false;
  const sync = (): void => {
    const on = hover || focused || menuOpen || palOpen || mode === "pen"; // ペンの間は色と消しゴムを使うので出したままにする
    ui.style.opacity = on ? "1" : "0";
    ui.style.pointerEvents = on || mode === "laser" ? "auto" : "none"; // レーザー中はページを送らないので、隠れたパネルを叩いて停止メニューへ戻れるようにする
    menu.style.display = menuOpen ? "block" : "none";
    palette.style.display = palOpen ? "block" : "none";
    more.setAttribute("aria-expanded", String(menuOpen));
  };
  function setMenu(open: boolean): void {
    const restore = !open && menu.contains(document.activeElement);
    if (open) { menu.style.left = `${more.offsetLeft}px`; setPalette(false); } // Google と同じく ⋮ の左端から上に開く
    menuOpen = open;
    sync();
    if (open) notesItem.focus();
    else if (restore) more.focus();
  }
  ui.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") { hover = true; sync(); } });
  ui.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") { hover = false; sync(); } });
  // 隠れたパネルはタッチを通すので pointerenter が来ない。マウスだけ位置からホバーを始める
  stage.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || ui.style.opacity !== "0") return;
    const b = ui.getBoundingClientRect();
    if (e.clientX >= b.left && e.clientX < b.right && e.clientY >= b.top && e.clientY < b.bottom) { hover = true; sync(); }
  });
  // レーザー中の隠れたパネルは、叩いても押さずに出すだけにする。中央の叩きは下の pointerup で出し入れする
  ui.addEventListener("click", (e) => { if (ui.style.opacity === "0") { e.stopPropagation(); e.preventDefault(); hover = true; sync(); } }, true);
  stage.addEventListener("pointerup", (e) => { if (e.pointerType !== "mouse" && !ui.contains(e.target as Node)) { hover = false; setMenu(false); setPalette(false); } });
  // マウスで押したボタンにもフォーカスは残るので、キーボードで動かしたフォーカス（:focus-visible）のときだけ見せる
  ui.addEventListener("focusin", (e) => { focused = (e.target as Element).matches(":focus-visible"); sync(); });
  ui.addEventListener("focusout", (e) => { focused = ui.contains(e.relatedTarget as Node | null); sync(); });
  const onOutside = (e: PointerEvent): void => { if ((menuOpen || palOpen) && !ui.contains(e.target as Node)) { setMenu(false); setPalette(false); } };
  document.addEventListener("pointerdown", onOutside);
  // 左右に払うか、左右 30% を叩く・押すとページを送る。タッチで中央を叩くとパネルを出し入れする。縦長の画面ではページの上下の余白も叩けるよう、ページの外の stage で受ける。
  // パネルの上、メニューを閉じる叩き、レーザー・ペンの間、2 本目の指では送らない。マウスで引くのは字を選ぶ操作なので払いにしない
  stage.style.touchAction = "pan-y pinch-zoom"; // 横の払いをブラウザーのスクロールに取られない（取られると pointercancel になる）
  let touch: { id: number; x: number; y: number; moved: boolean; direction: number; samples: { x: number; t: number }[]; panel: boolean } | null = null, drag = 0;
  const pointers = new Set<number>();
  const interactive = (target: EventTarget | null): boolean => target instanceof Element && (ui.contains(target) || !!target.closest("a[href]"));
  // 払う間はページを指について動かす（動かないと、払いを受けているか分からない）。離したら元に戻し、ずれを返す
  const letGo = (): number => { const dx = drag; drag = 0; if (slide) slide.style.transform = ""; ink.style.transform = ""; touch = null; return dx; };
  // 払う間は隣のページを横に並べて見せる（送るときの動きと同じ並び。隣が見えないと、ページだけが浮いて動く）
  let peek: { i: number; side: number; r: RenderedPage; svg: SVGSVGElement; layer: HTMLDivElement } | null = null;
  const dropPeek = (): void => { peek?.layer.remove(); peek = null; };
  const press = (e: PointerEvent): void => { pointers.add(e.pointerId); back(letGo()); };
  document.addEventListener("pointerdown", press, true);
  stage.addEventListener("pointerdown", (e) => {
    touch = pointers.size === 1 && e.button === 0 && !mode && !menuOpen && !palOpen && !interactive(e.target) ? { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, direction: 0, samples: [{ x: e.clientX, t: e.timeStamp }], panel: hover } : null; // panel: 上の pointerup が隠す前に、出ていたか
    if (touch) stopTurn(); // 滑っている途中のページをつかんだら、動きを終えてから指につける
  });
  // 全体の平均では、途中で止めたり引き返した操作にも最初の勢いが残る。直近 100ms の同じ向きの動きだけで予測する
  function velocity(e: PointerEvent): number {
    if (!touch) return 0;
    touch.moved ||= Math.hypot(e.clientX - touch.x, e.clientY - touch.y) >= 10;
    const samples = touch.samples, last = samples[samples.length - 1]!, direction = Math.sign(e.clientX - last.x);
    if (direction) {
      if (touch.direction && direction !== touch.direction) samples.splice(0, samples.length - 1);
      touch.direction = direction;
    }
    samples.push({ x: e.clientX, t: e.timeStamp });
    const cutoff = e.timeStamp - 100;
    // 境界をまたぐ移動も数えるため、直前の点を残して窓の始点を補間する
    while (samples.length > 2 && samples[1]!.t <= cutoff) samples.shift();
    const first = samples[0]!, next = samples[1]!, start = Math.max(first.t, cutoff), dt = e.timeStamp - start;
    const x = start > first.t ? first.x + (next.x - first.x) * (start - first.t) / (next.t - first.t) : first.x;
    return dt > 0 ? (e.clientX - x) / dt : 0;
  }
  stage.addEventListener("pointermove", (e) => {
    if (touch?.id !== e.pointerId || e.pointerType === "mouse" || !slide) return;
    velocity(e);
    const dx = e.clientX - touch.x, i = page + (dx < 0 ? 1 : -1), end = i < 0 || i >= renderer.pageCount(cur);
    drag = end ? dx / 3 : dx; // 先のないほうへは重く動かし、送れないことを見せる
    slide.style.transform = ink.style.transform = `translateX(${drag}px)`;
    if (!dx || end || peek?.i !== i) dropPeek();
    if (dx && !end && !peek) paintPeek(i);
    if (peek) peek.svg.style.transform = `translateX(calc(${peek.side}% + ${drag}px))`;
  });
  // 外でマウスを離した場合も終える。複数指の後は、全員が離れるまで次の操作を始めない
  const release = (e: PointerEvent): void => { pointers.delete(e.pointerId); if (touch?.id === e.pointerId) back(letGo()); };
  document.addEventListener("pointerup", release);
  document.addEventListener("pointercancel", release);
  stage.addEventListener("pointerup", (e) => {
    if (touch?.id !== e.pointerId) return;
    const v = velocity(e), dx = e.clientX - touch.x, dy = e.clientY - touch.y, tapped = !touch.moved && Math.hypot(dx, dy) < 10, panel = touch.panel;
    const b = stage.getBoundingClientRect(), r = (e.clientX - b.left) / b.width, width = frame.getBoundingClientRect().width, moved = letGo();
    // Apple の予測停止位置と同じ考え方で、止めて離せば半幅、払えば直近の速度を加える。200ms はこのビューアーの調整値
    const projected = dx + v * 200;
    if (mode || interactive(e.target) || (e.pointerType === "mouse" && document.getSelection()?.isCollapsed === false)) return back(moved);
    if (e.pointerType !== "mouse" && width > 0 && Math.abs(dx) >= Math.max(40, width * 0.1) && projected * Math.sign(dx) >= width / 2 && Math.abs(dx) > Math.abs(dy)) turn(dx < 0 ? 1 : -1, moved);
    else if (tapped && (r < 0.3 || r > 0.7)) turn(r > 0.7 ? 1 : -1, moved);
    else { back(moved); if (tapped && e.pointerType !== "mouse") { hover = !panel; sync(); } }
  });
  // 払い・叩きで送るときは、前のページを押し出して次のページを横から入れる（瞬時に替わると、どちらへ送ったか分からない）。キーとボタンは Google の発表と同じく瞬時に替える
  let outgoing: HTMLDivElement | null = null, motions: Animation[] = [];
  function stopTurn(): void {
    for (const motion of motions) motion.cancel();
    motions = [];
    outgoing?.remove();
    outgoing = null;
  }
  const still = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;
  /** 指で dx だけずらしたページを元の位置へ戻す */
  function back(dx: number): void {
    if (!dx || !slide || still()) return dropPeek();
    const timing = { duration: 150, easing: "ease-out" };
    for (const layer of [slide, ink]) motions.push(layer.animate([{ transform: `translateX(${dx}px)` }, { transform: "none" }], timing));
    if (!peek) return;
    const leaving = peek.svg, layer = peek.layer, side = peek.side; // 隣のページも外へ戻す
    peek = null;
    const motion = leaving.animate([{ transform: `translateX(calc(${side}% + ${dx}px))` }, { transform: `translateX(${side}%)` }], timing);
    motions.push(motion);
    motion.finished.then(() => layer.remove(), () => layer.remove());
  }
  /** dx は指でずらしてあった分。そこから続けて滑らせる */
  function turn(d: 1 | -1, dx = 0): void {
    const old = slide, from = page;
    show(page + d, false, true); // 払う間に隣に見せていたページは、paint がそのまま入ってくるページにする
    try {
      dropPeek();
      if (page === from || !old || !slide || slide === old) return back(dx);
      if (still()) return;
      const leaving = el("div", { position: "absolute", inset: "0", pointerEvents: "none" });
      leaving.inert = true; // 退出中のページのリンクへ Tab で入らない
      leaving.append(old);
      slide.after(leaving);
      outgoing = leaving;
      const timing = { duration: 250, easing: "ease-out" };
      motions = [
        slide.animate([{ transform: `translateX(calc(${d * 100}% + ${dx}px))` }, { transform: "none" }], timing),
        old.animate([{ transform: `translateX(${dx}px)` }, { transform: `translateX(${-d * 100}%)` }], timing),
      ];
      motions[1]!.finished.then(() => leaving.remove(), () => leaving.remove());
    } finally {
      report(renderer.pageCount(cur)); // ホストが操作しても、この送り方の動きをすべて取り消せるよう、設定後に知らせる
    }
  }

  pages.append(ink);
  frame.append(pages);
  stage.append(frame, ui, mark);
  root.replaceChildren(stage, notes, checks);

  let slide: SVGSVGElement | null = null, shown = "", settled = false, generation = 0, reported = "";
  function toSvg(text: string): SVGSVGElement {
    const doc = new DOMParser().parseFromString(text, "image/svg+xml"); // innerHTML ではなく XML として読む（SVG の中の文字は escape 済み）
    const svg = document.importNode(doc.documentElement, true) as unknown as SVGSVGElement;
    svg.setAttribute("width", "100%");
    svg.setAttribute("height", "100%");
    Object.assign(svg.style, { display: "block", position: "absolute", top: "0", left: "0" }); // 隣に並べるページと同じ置き方にし、そのまま入れ替えられるようにする
    svg.style.setProperty("text-spacing-trim", "space-all"); // Chrome の既定は続く約物（「）、」）を詰め、測った行の幅（webfonts.ts）からずれる
    return svg;
  }
  function paintPeek(i: number): void {
    if (!slide) return;
    const r = renderer.renderPage(cur, i);
    if (!peek) {
      peek = { i, side: i > page ? 100 : -100, r, svg: toSvg(r.svg), layer: el("div", { position: "absolute", inset: "0", pointerEvents: "none" }) };
      peek.layer.inert = true; // SVG 自体の inert は効かないので、HTML の親でフォーカスも止める
      peek.layer.append(peek.svg);
      slide.after(peek.layer);
    } else if (peek.r.svg !== r.svg) {
      const svg = toSvg(r.svg);
      peek.svg.replaceWith(svg);
      peek.svg = svg;
    }
    peek.r = r;
    Object.assign(peek.svg.style, { pointerEvents: "none", visibility: slide.style.visibility, transform: `translateX(calc(${peek.side}% + ${drag}px))` });
  }
  /** 見ているページを描き（中身が同じなら SVG を差し替えない）、点検の欄を替える。描いて分かった指摘を返す */
  function paint(): { fonts: string[]; rendered: Diagnostic[] } {
    const n = renderer.pageCount(cur), ready = peek?.i === page ? peek : null, r = ready?.r ?? renderer.renderPage(cur, page);
    if (r.svg !== shown) {
      const svg = ready?.svg ?? toSvg(r.svg);
      if (ready) { peek = null; ready.layer.remove(); svg.style.transform = svg.style.pointerEvents = ""; }
      const vb = svg.viewBox.baseVal, ratio = vb && vb.width && vb.height ? vb.width / vb.height : 16 / 9;
      Object.assign(frame.style, { aspectRatio: String(ratio), width: `min(100cqw, calc(100cqh * ${ratio}))` });
      ui.style.setProperty("--u", `max(.4px, min(.06cqw, calc(.06cqh * ${ratio})))`); // 枠と同じ式でページの幅を出す（ui は枠の外にある）
      if (touch) svg.style.transform = `translateX(${drag}px)`;
      slide?.remove();
      pages.prepend(svg);
      slide = svg;
      shown = r.svg;
      W = vb?.width || 960;
      H = vb?.height || 540;
      ink.setAttribute("viewBox", `0 0 ${W} ${H}`);
      glow.setAttribute("r", String(W * 0.012));
      dot.setAttribute("r", String(W * 0.006));
    }
    if (slide) slide.style.visibility = settled ? "" : "hidden"; // 同じ SVG の更新でも、新しい書体がそろうまで見せない
    if (settled && peek) paintPeek(peek.i);
    num.value = String(page + 1);
    num.title = `${page + 1} / ${n}`;
    num.setAttribute("aria-label", `ページ番号（全 ${n} ページ）`);
    notes.textContent = r.notes || "（ノートなし）";
    const rendered: Diagnostic[] = r.warnings.map((m) => ({ rule: "layout/render-warning", layer: "layout", severity: "warn", page: page + 1, message: m }));
    list(rendered);
    return { fonts: r.fonts, rendered };
  }
  function list(extra: Diagnostic[]): void {
    const ds = [...diagnostics.filter((d) => d.page === page + 1 || d.page === 0), ...extra]; // デッキ全体の指摘はどのページにも出す
    const sp = suppressed.filter((d) => d.page === page + 1 || d.page === 0);
    checkLabel.textContent = sp.length ? `点検 ${ds.length}（抑制 ${sp.length}）` : `点検 ${ds.length}`;
    const lines = ds.map((d) => `${d.severity === "error" ? "要修正" : "要確認"} [${d.rule}] ${d.page ? "" : "デッキ: "}${d.message}${d.where ? `（${d.where}）` : ""}`);
    if (sp.length) {
      if (lines.length) lines.push("");
      lines.push(`-- 抑制 ${sp.length} 件 --`);
      for (const d of sp) lines.push(`抑制 [${d.rule}] ${d.page ? "" : "デッキ: "}${d.message}${d.where ? `（${d.where}）` : ""}（理由: ${d.reason}）`);
    }
    checks.textContent = lines.join("\n") || "（指摘なし）";
  }
  function show(i: number, reset = false, swiping = false): void {
    if (!swiping) { letGo(); dropPeek(); }
    stopTurn();
    const n = renderer.pageCount(cur);
    const next = Math.max(0, Math.min(n - 1, i));
    if (reset || next !== page) clearStrokes();
    if (!n) { if (!swiping) report(0); return; }
    page = next;
    paint();
    if (location.hash !== `#p${page + 1}`) history.replaceState(null, "", `#p${page + 1}`);
    // 書体がそろったら描き直し、使えない書体には印を出す（黙って代わりの書体で描かない。計画の「書体をそろえる」）。行の幅もブラウザーで測り、engine とずれたら知らせる
    const at = page, version = generation;
    void fonts.then((reasons) => {
      if (generation !== version || page !== at || !slide || !frame.isConnected) return; // 読み終える前にデッキ・ページが替わったか、閉じた
      settled = true;
      const { fonts: used, rendered } = paint();
      slide.style.visibility = "";
      const svg = slide, text = new Map<string, string>();
      for (const span of Array.from(svg.querySelectorAll("tspan[font-family]"))) {
        const key = `${span.getAttribute("font-family")!.replace(/^["']|["']$/g, "")}:${span.getAttribute("font-weight") ?? "400"}`;
        text.set(key, (text.get(key) ?? "") + span.textContent);
      }
      const bad = missingFonts(used, document.fonts as unknown as Iterable<FontFace>, (font, key) => document.fonts.check(font, text.get(key) || " "));
      mark.textContent = bad.length ? `書体がない: ${bad.join("、")}` : "";
      mark.style.display = bad.length ? "block" : "none";
      const found = [...rendered, ...bad.map((f): Diagnostic => ({ rule: "layout/font-missing", layer: "layout", severity: "warn", page: at + 1, message: `書体 ${f} が使えない（代わりの書体で描いている。${reasons[f] ?? "ページの @font-face か Google Fonts に、この書体・太さがない"}）` }))];
      let worst: [number, string] = [0, ""];
      for (const t of Array.from(svg.querySelectorAll<SVGTextElement>("text[data-kumu-max]"))) {
        const d = t.getComputedTextLength() - Number(t.dataset.kumuMax);
        if (d > worst[0]) worst = [d, t.textContent ?? ""];
      }
      if (worst[0] > OVER_PT) found.push({ rule: "layout/width-drift", layer: "layout", severity: "warn", page: at + 1, message: `「${[...worst[1].trim()].slice(0, 20).join("")}」の行が、ブラウザーで枠から ${worst[0].toFixed(1)} pt はみ出す（切れる所のない語か、ブラウザーの字幅のずれ）` });
      list(found);
      o.onDiagnostics?.(at + 1, found);
    });
    if (!swiping) report(n);
  }
  function report(n: number): void {
    if (reported === `${page}/${n}`) return; // 書体の描き直しや動かない操作では知らせない
    reported = `${page}/${n}`;
    o.onPage?.(page, n);
  }
  const onKey = (e: KeyboardEvent): void => {
    // 非アクティブな文書でフォーカスイベントが届かなくても、キー操作時の位置で表示を更新する
    focused = ui.contains(document.activeElement);
    sync();
    if (e.target === num || e.metaKey || e.ctrlKey || e.altKey) return; // ページ番号を打っている間と、ブラウザーのショートカット（⌘F など）は取らない
    if (e.key === " " && e.target !== root) return; // ボタンの Space は、ページ送りにせず標準の押す動作を残す
    if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") show(page + 1);
    else if (e.key === "ArrowLeft" || e.key === "PageUp") show(page - 1);
    else if (e.key === "Home") show(0);
    else if (e.key === "End") show(Infinity);
    else if (canFull && (e.key === "f" || e.key === "F")) fullscreen();
    else if (e.key === "n" || e.key === "N") toggleNotes();
    else if (e.key === "l" || e.key === "L") setMode(e.shiftKey ? "pen" : "laser"); // Shift+L がペン（Google と同じ）。Caps Lock の L は shiftKey がないのでレーザー
    else if (e.key === "e" || e.key === "E") clearStrokes();
    else if (e.key === "c" || e.key === "C") toggleChecks();
    else if (e.key === "Escape" && (menuOpen || palOpen || mode)) { if (menuOpen || palOpen) { setMenu(false); setPalette(false); } else setMode(mode as "laser" | "pen"); }
    else return;
    e.preventDefault();
  };
  const onFonts = (): void => show(page); // ページの書体があとから届いた（世代が変われば描き直す）
  const onHash = (): void => { const m = /^#p(\d+)$/.exec(location.hash); if (m) show(Number(m[1]) - 1); }; // ページへのリンク（#p12）
  root.addEventListener("keydown", onKey);
  window.addEventListener("hashchange", onHash);
  document.fonts.addEventListener("loadingdone", onFonts);
  const h = /^#p(\d+)$/.exec(location.hash);
  show(o.start ?? (h ? Number(h[1]) - 1 : 0));
  root.focus();
  return {
    show: (i) => show(i), next: () => show(page + 1), prev: () => show(page - 1),
    update(next) { // ライブの更新で変わったデッキを描き直す（増えた字の書体も取る）
      assertSceneFormat(next.deck); dropPeek(); generation++; settled = false;
      if (!o.renderer && (next.webFonts !== drawn.webFonts || !sameImages(next.images, drawn.images))) renderer = own(next);
      drawn = next; cur = next.deck; diagnostics = next.diagnostics ?? []; suppressed = next.suppressed ?? [];
      fonts = renderer.ready(cur).catch(() => ({})); show(page, true);
    },
    get page() { return page; },
    destroy() { stopTurn(); generation++; document.fonts.removeEventListener("loadingdone", onFonts); root.removeEventListener("keydown", onKey); document.removeEventListener("pointerdown", onOutside); document.removeEventListener("pointerdown", press, true); document.removeEventListener("pointerup", release); document.removeEventListener("pointercancel", release); window.removeEventListener("hashchange", onHash); root.replaceChildren(); },
  };
}

function sameImages(a: Record<string, string> = {}, b: Record<string, string> = {}): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

export { mountCanvasViewer, renderCanvasToSvg, type CanvasInput, type CanvasViewer, type CanvasScene } from "./canvas-viewer.ts";

import { diagnosticLine, tr } from "@kumu/ui";
// 組んだデッキ（kumu/compile か CLI の結果）を描いて並べて見せる（ページ送り、画面に合わせた拡大縮小、全画面、ノート）。配置は決めない。操作は表示領域の左下に重ね、ホバーのとき（タッチでは中央を叩いたとき）だけ見せる。
// kumu/viewer の入口。描くのに要るものはここから出し、組む部品（engine・spec・theme）は読まない（見せるだけのページが軽く済む。browser.test.ts が見る）。
// 厳しい CSP（script-src 'self'）で動くように、eval も new Function もインラインのハンドラーも使わない。見た目は viewer.css の class で付け、動く値だけを CSSOM（el.style）で書く（style 属性の文字列を書かない）。
import { createRef } from "preact";
import type { PenPoint, PenStroke } from "@kumu/ui";
import { assertSceneFormat, SCENE_FORMAT, type SceneDeck, type SceneDiagnostic, type SceneSuppressedDiagnostic } from "@kumu/core/scene";
import { createRenderer, type RenderedPage, type Renderer } from "./renderer.ts";
import { missingFonts } from "./webfonts.ts";
import { drawSlides, PEN_COLORS, type SlideMode, type SlideRefs } from "./viewer-ui.tsx";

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

/** 払う間の隣のページや退出中のページを入れる層 */
function layer(): HTMLDivElement {
  const e = document.createElement("div");
  e.className = "kumu-viewer-layer";
  e.inert = true; // SVG 自体の inert は効かないので、HTML の親でフォーカスも止める（退出中のページのリンクへ Tab で入らない）
  return e;
}

/** root の中にビューアーを作る。renderer を省くと input の images・webFonts で createRenderer() を作って描く（書体はページの @font-face か、なければ Google Fonts から取る）。diagnostics は lint の結果（CLI と同じデータ）。
 * 見た目は viewer.css（`@mats16/kumu/viewer.css`）で付けるので、ページに読み込んでおく。
 * 書体がそろうまではページを見せない（代わりの書体の幅で行を決めない）。書体があとから届いたら描き直す。
 * onDiagnostics は、ページを見せて書体を読み終えたあとに、そのページを描いて分かった指摘（layout/render-warning・layout/font-missing・layout/width-drift）を受け取る。
 * onPage は、見せるページ（page と同じ 0 からの番号）か全ページ数が変わるたびに受け取る（開いたとき、操作・show・#p12・update のあと。count 0 は空のデッキ） */
export function mountViewer(root: HTMLElement, input: ViewerInput, o: ViewerOptions = {}): Viewer {
  assertSceneFormat(input.deck);
  let cur = input.deck, page = 0, diagnostics = input.diagnostics ?? [], suppressed = input.suppressed ?? [], drawn = input;
  // renderer のキャッシュのキーは画像の中身を含まないので、画像が替われば作り直す（同じ参照のまま中身だけ替わると古い SVG が返る）
  const own = (i: ViewerInput): Renderer => createRenderer({ resolveImage: (u) => i.images?.[u] ?? null, ...(i.webFonts === undefined ? {} : { webFonts: i.webFonts }) });
  let renderer = o.renderer ?? own(input);
  let fonts: Promise<Record<string, string>>, fontLanguage: string;

  root.classList.add("kumu-viewer");
  root.tabIndex = 0;
  // 全画面の許可や API のない埋め込みでは、項目を出さず F も取らない
  const canFull = document.fullscreenEnabled === true && typeof root.requestFullscreen === "function";
  const fullscreen = (): void => void (document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen()).catch(() => {}); // ユーザーの操作なしの要求などは断られる

  // 操作の部品（viewer-ui.tsx）の状態。変えたら draw で描き直す
  const refs: SlideRefs = { stage: createRef(), pages: createRef(), ink: createRef(), ui: createRef(), num: createRef(), more: createRef(), menu: createRef(), pen: createRef(), erase: createRef(), palette: createRef() };
  let count = 0, ratio: number | null = null, W = 960, H = 540, notesOpen = false, checksOpen = false, notes = "", checks = "", checkLabel = tr("Checks (0)", "点検 0"), mark = "";
  let destroyed = false, hover = false, focused = false, menuOpen = false, palOpen = false, menuLeft = 0, paletteLeft = 0, mode: SlideMode = "", penColor: string = PEN_COLORS[0][0];
  let strokes: PenStroke[] = [], line: PenStroke | null = null, laser: PenPoint | null = null;
  const shown = (): boolean => hover || focused || menuOpen || palOpen || mode === "pen"; // ペンの間は色と消しゴムを使うので出したままにする
  const draw = (): void => {
    if (destroyed) return; // 破棄で発生する focusout から Preact のアンマウントへ再入しない
    drawSlides(root, {
      refs, page, count, ratio, width: W, height: H,
      shown: shown(), pass: shown() || mode === "laser", // レーザー中はページを送らないので、隠れたパネルを叩いて停止メニューへ戻れるようにする
      menuOpen, palOpen, menuLeft, paletteLeft, mode, color: penColor, canFull, notesOpen, checksOpen, notes, checks, checkLabel, mark, strokes, laser,
      show: (i) => show(i), setMenu, setPalette, setMode, setColor: (c) => { penColor = c; setPalette(false); }, clearStrokes,
      toggleNotes: () => { notesOpen = !notesOpen; draw(); }, toggleChecks: () => { checksOpen = !checksOpen; draw(); }, fullscreen,
      numKey: (e) => {
        const num = e.currentTarget as HTMLInputElement;
        if (e.key === "Enter") { const k = Number(num.value); if (Number.isInteger(k) && k >= 1) show(k - 1); else num.value = String(page + 1); num.select(); }
        else if (e.key === "Escape") { num.value = String(page + 1); root.focus(); }
      },
      numBlur: () => { refs.num.current!.value = String(page + 1); },
    });
  };
  draw();
  const stage = refs.stage.current!, pages = refs.pages.current!, ink = refs.ink.current!, ui = refs.ui.current!, frame = pages.parentElement!;

  function clearStrokes(): void { line = null; strokes = []; draw(); }
  function setPalette(open: boolean): void {
    const restore = !open && refs.palette.current!.contains(document.activeElement);
    if (open) { paletteLeft = refs.pen.current!.offsetLeft; setMenu(false); }
    palOpen = open;
    draw();
    if (open) refs.palette.current!.querySelector<HTMLElement>('[aria-pressed="true"]')!.focus();
    else if (restore) (mode === "pen" ? refs.pen.current! : root).focus();
  }
  function setMenu(open: boolean): void {
    const restore = !open && refs.menu.current!.contains(document.activeElement);
    if (open) { menuLeft = refs.more.current!.offsetLeft; setPalette(false); } // Google と同じく ⋮ の左端から上に開く
    menuOpen = open;
    draw();
    if (open) refs.menu.current!.querySelector("button")!.focus();
    else if (restore) refs.more.current!.focus();
  }
  /** 同じものを選ぶと止める */
  function setMode(m: "laser" | "pen"): void {
    const penFocused = document.activeElement === refs.pen.current || document.activeElement === refs.erase.current;
    mode = mode === m ? "" : m;
    line = null;
    laser = null;
    setPalette(false);
    if (penFocused && mode !== "pen") root.focus();
  }

  // レーザーポインターとペン。点はページの幅・高さに対する比で持つので、窓の大きさが変わっても線がずれない。書いた線はページを替えると消す（Google と同じ）
  const at = (e: PointerEvent): PenPoint => { const b = ink.getBoundingClientRect(); return { x: (e.clientX - b.left) / b.width, y: (e.clientY - b.top) / b.height }; };
  ink.addEventListener("pointerdown", (e) => {
    if (mode !== "pen") return;
    ink.setPointerCapture(e.pointerId);
    line = { points: [at(e)], color: penColor };
    strokes = [...strokes, line];
    draw();
  });
  ink.addEventListener("pointermove", (e) => {
    if (mode === "laser") laser = at(e);
    else if (line) line.points.push(at(e));
    else return;
    draw();
  });
  ink.addEventListener("pointerup", () => { line = null; });
  ink.addEventListener("pointercancel", () => { line = null; });
  ink.addEventListener("pointerleave", () => { if (laser) { laser = null; draw(); } });

  ui.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") { hover = true; draw(); } });
  ui.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") { hover = false; draw(); } });
  // 隠れたパネルはタッチを通すので pointerenter が来ない。マウスだけ位置からホバーを始める
  stage.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || shown()) return;
    const b = ui.getBoundingClientRect();
    if (e.clientX >= b.left && e.clientX < b.right && e.clientY >= b.top && e.clientY < b.bottom) { hover = true; draw(); }
  });
  // レーザー中の隠れたパネルは、叩いても押さずに出すだけにする。中央の叩きは下の pointerup で出し入れする
  ui.addEventListener("click", (e) => { if (!shown()) { e.stopPropagation(); e.preventDefault(); hover = true; draw(); } }, true);
  stage.addEventListener("pointerup", (e) => { if (e.pointerType !== "mouse" && !ui.contains(e.target as Node)) { hover = false; setMenu(false); setPalette(false); } });
  // マウスで押したボタンにもフォーカスは残るので、キーボードで動かしたフォーカス（:focus-visible）のときだけ見せる
  ui.addEventListener("focusin", (e) => { focused = (e.target as Element).matches(":focus-visible"); draw(); });
  ui.addEventListener("focusout", (e) => { focused = ui.contains(e.relatedTarget as Node | null); draw(); });
  const onOutside = (e: PointerEvent): void => { if ((menuOpen || palOpen) && !ui.contains(e.target as Node)) { setMenu(false); setPalette(false); } };
  document.addEventListener("pointerdown", onOutside);
  // 左右に払うか、左右 30% を叩く・押すとページを送る。タッチで中央を叩くとパネルを出し入れする。縦長の画面ではページの上下の余白も叩けるよう、ページの外の stage で受ける。
  // パネルの上、メニューを閉じる叩き、レーザー・ペンの間、2 本目の指では送らない。マウスで引くのは字を選ぶ操作なので払いにしない（横の払いをブラウザーのスクロールに取られないよう、stage の touch-action は viewer.css で pan-y にする）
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
    else { back(moved); if (tapped && e.pointerType !== "mouse") { hover = !panel; draw(); } }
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
      const leaving = layer();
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

  let slide: SVGSVGElement | null = null, shownSvg = "", settled = false, generation = 0, reported = "";
  function toSvg(text: string): SVGSVGElement {
    const doc = new DOMParser().parseFromString(text, "image/svg+xml"); // innerHTML ではなく XML として読む（SVG の中の文字は escape 済み）
    const svg = document.importNode(doc.documentElement, true) as unknown as SVGSVGElement;
    svg.setAttribute("width", "100%");
    svg.setAttribute("height", "100%");
    svg.classList.add("kumu-viewer-page"); // 隣に並べるページと同じ置き方にし、そのまま入れ替えられるようにする
    return svg;
  }
  function paintPeek(i: number): void {
    if (!slide) return;
    const r = renderer.renderPage(cur, i);
    if (!peek) {
      peek = { i, side: i > page ? 100 : -100, r, svg: toSvg(r.svg), layer: layer() };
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
    if (r.svg !== shownSvg) {
      const svg = ready?.svg ?? toSvg(r.svg);
      if (ready) { peek = null; ready.layer.remove(); svg.style.transform = svg.style.pointerEvents = ""; }
      const vb = svg.viewBox.baseVal;
      ratio = vb && vb.width && vb.height ? vb.width / vb.height : 16 / 9;
      if (touch) svg.style.transform = `translateX(${drag}px)`;
      slide?.remove();
      pages.prepend(svg);
      slide = svg;
      shownSvg = r.svg;
      W = vb?.width || 960;
      H = vb?.height || 540;
    }
    if (slide) slide.style.visibility = settled ? "" : "hidden"; // 同じ SVG の更新でも、新しい書体がそろうまで見せない
    if (settled && peek) paintPeek(peek.i);
    count = n;
    refs.num.current!.value = String(page + 1);
    notes = r.notes || tr("No notes", "（ノートなし）");
    const rendered: Diagnostic[] = r.warnings.map((m) => ({ rule: "layout/render-warning", layer: "layout", severity: "warn", page: page + 1, message: m }));
    list(rendered);
    return { fonts: r.fonts, rendered };
  }
  function list(extra: Diagnostic[]): void {
    const ds = [...diagnostics.filter((d) => d.page === page + 1 || d.page === 0), ...extra]; // デッキ全体の指摘はどのページにも出す
    const sp = suppressed.filter((d) => d.page === page + 1 || d.page === 0);
    checkLabel = sp.length ? tr(`Checks (${ds.length}, ${sp.length} suppressed)`, `点検 ${ds.length}（抑制 ${sp.length}）`) : tr(`Checks (${ds.length})`, `点検 ${ds.length}`);
    const lines = ds.map(diagnosticLine);
    if (sp.length) {
      if (lines.length) lines.push("");
      lines.push(tr(`-- Suppressed (${sp.length}) --`, `-- 抑制 ${sp.length} 件 --`));
      for (const d of sp) lines.push(tr(`Suppressed [${d.rule}] ${d.page ? "" : "Deck: "}${d.message}${d.where ? ` (${d.where})` : ""} (reason: ${d.reason})`, `抑制 [${d.rule}] ${d.page ? "" : "デッキ: "}${d.message}${d.where ? `（${d.where}）` : ""}（理由: ${d.reason}）`));
    }
    checks = lines.join("\n") || tr("No findings", "（指摘なし）");
    draw();
  }
  function show(i: number, reset = false, swiping = false): void {
    if (!swiping) { letGo(); dropPeek(); }
    stopTurn();
    // 読み込みに失敗した理由も画面の言語に合わせる。
    if (reset || fontLanguage !== document.documentElement.lang) {
      generation++;
      fontLanguage = document.documentElement.lang;
      fonts = renderer.ready(cur).catch(() => ({}));
    }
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
      mark = bad.length ? tr(`Missing fonts: ${bad.join(", ")}`, `書体がない: ${bad.join("、")}`) : "";
      const found = [...rendered, ...bad.map((f): Diagnostic => ({
        rule: "layout/font-missing", layer: "layout", severity: "warn", page: at + 1,
        message: tr(`Using a fallback for ${f}. ${reasons[f] ?? "This family and weight are missing from the page's @font-face rules or Google Fonts."}`,
          `書体 ${f} が使えない（代わりの書体で描いている。${reasons[f] ?? "ページの @font-face か Google Fonts に、この書体・太さがない"}）`),
      }))];
      let worst: [number, string] = [0, ""];
      for (const t of Array.from(svg.querySelectorAll<SVGTextElement>("text[data-kumu-max]"))) {
        const d = t.getComputedTextLength() - Number(t.dataset.kumuMax);
        if (d > worst[0]) worst = [d, t.textContent ?? ""];
      }
      if (worst[0] > OVER_PT) found.push({ rule: "layout/width-drift", layer: "layout", severity: "warn", page: at + 1, message: tr(`“${[...worst[1].trim()].slice(0, 20).join("")}” exceeds its frame by ${worst[0].toFixed(1)} pt. Check for unbreakable text or differences in browser font metrics.`, `「${[...worst[1].trim()].slice(0, 20).join("")}」の行が、ブラウザーで枠から ${worst[0].toFixed(1)} pt はみ出す（切れる所のない語か、ブラウザーの字幅のずれ）`) });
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
    draw();
    if (e.target === refs.num.current || e.metaKey || e.ctrlKey || e.altKey) return; // ページ番号を打っている間と、ブラウザーのショートカット（⌘F など）は取らない
    if (e.key === " " && e.target !== root) return; // ボタンの Space は、ページ送りにせず標準の押す動作を残す
    if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") show(page + 1);
    else if (e.key === "ArrowLeft" || e.key === "PageUp") show(page - 1);
    else if (e.key === "Home") show(0);
    else if (e.key === "End") show(Infinity);
    else if (canFull && (e.key === "f" || e.key === "F")) fullscreen();
    else if (e.key === "n" || e.key === "N") { notesOpen = !notesOpen; draw(); }
    else if (e.key === "l" || e.key === "L") setMode(e.shiftKey ? "pen" : "laser"); // Shift+L がペン（Google と同じ）。Caps Lock の L は shiftKey がないのでレーザー
    else if (e.key === "e" || e.key === "E") clearStrokes();
    else if (e.key === "c" || e.key === "C") { checksOpen = !checksOpen; draw(); }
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
      assertSceneFormat(next.deck); dropPeek(); settled = false;
      if (!o.renderer && (next.webFonts !== drawn.webFonts || !sameImages(next.images, drawn.images))) renderer = own(next);
      drawn = next; cur = next.deck; diagnostics = next.diagnostics ?? []; suppressed = next.suppressed ?? [];
      show(page, true);
    },
    get page() { return page; },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      stopTurn(); generation++; document.fonts.removeEventListener("loadingdone", onFonts); root.removeEventListener("keydown", onKey); document.removeEventListener("pointerdown", onOutside); document.removeEventListener("pointerdown", press, true); document.removeEventListener("pointerup", release); document.removeEventListener("pointercancel", release); window.removeEventListener("hashchange", onHash);
      drawSlides(root, null); root.replaceChildren(); root.classList.remove("kumu-viewer");
    },
  };
}

function sameImages(a: Record<string, string> = {}, b: Record<string, string> = {}): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

export { mountCanvasViewer, renderCanvasToSvg, type CanvasInput, type CanvasViewer, type CanvasScene } from "./canvas-viewer.ts";

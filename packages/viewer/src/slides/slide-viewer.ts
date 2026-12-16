import { htmlRenderer } from "../html-slide.ts";
import { createSlideStage } from "./slide-stage.ts";
import { listenPageLinks, pageFromHash, replacePageHash } from "../page-links.ts";
import { createRef } from "preact";
import { diagnosticLine, tr, type PenPoint, type PenStroke } from "@kumu/ui";
import { assertSceneFormat, type SceneDiagnostic as Diagnostic } from "@kumu/core/scene";
import { createRenderer, type Renderer } from "@kumu/render/renderer";
import type { ViewerInput } from "@kumu/render/viewer-input";
import { measurePageText } from "@kumu/render/webfonts";
import { drawSlides, PEN_COLORS, type SlideMode, type SlideRefs } from "./SlideControls.tsx";

export type ViewerOptions = {
  /** 渡すと images・webFonts の代わりにこれで描く（画像が変わっても作り直さない） */
  renderer?: Renderer;
  start?: number;
  /** false ならホストの URL に触れず、ページリンクは表示内で処理する。 */
  syncHash?: boolean;
  /** false なら開いたときにホストのフォーカスを移さない。 */
  autoFocus?: boolean;
  onDiagnostics?: (page: number, ds: Diagnostic[]) => void;
  onPage?: (index: number, count: number) => void;
};

export type Viewer = {
  show(i: number): void; next(): void; prev(): void;
  /** 直したデッキを描き直す（中身の変わらない SVG は差し替えない）。点検の欄も替える。画像が変われば描く部品を作り直す */
  update(input: ViewerInput): void;
  readonly page: number; destroy(): void;
};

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
  let renderer = htmlRenderer(input) ?? o.renderer ?? own(input);
  let fonts: Promise<Record<string, string>>, fontLanguage: string;

  const abort = new AbortController(), { signal } = abort;
  const syncHash = o.syncHash ?? true;
  const tabIndex = root.getAttribute("tabindex"), hadClass = root.classList.contains("kumu-viewer");
  root.classList.add("kumu-viewer");
  root.tabIndex = 0;
  // 全画面の許可や API のない埋め込みでは、項目を出さず F も取らない
  const canFull = document.fullscreenEnabled === true && typeof root.requestFullscreen === "function";
  const fullscreen = (): void => void (document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen()).catch(() => {}); // ユーザーの操作なしの要求などは断られる

  // 操作の部品（SlideControls.tsx）の状態。変えたら draw で描き直す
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
  document.addEventListener("pointerdown", onOutside, { signal });
  const slides = createSlideStage({ stage, pages, ink, ui, signal }, {
    canTurn: () => !mode && !menuOpen && !palOpen,
    panelVisible: () => hover,
    setPanelVisible: (visible) => { hover = visible; draw(); },
    renderPage: (i) => renderer.renderPage(cur, i),
    turnTo: (i) => show(i, false, true),
    reportPage: () => report(count),
  });

  let settled = false, generation = 0, reported = "";
  /** 見ているページを描き（中身が同じなら SVG を差し替えない）、点検の欄を替える。描いて分かった指摘を返す */
  function paint() {
    count = renderer.pageCount(cur);
    const { svg, result: r } = slides.paint(page, count, settled);
    const vb = svg instanceof SVGSVGElement ? svg.viewBox.baseVal : undefined;
    ratio = vb && vb.width && vb.height ? vb.width / vb.height : 16 / 9;
    W = vb?.width || 960;
    H = vb?.height || 540;
    refs.num.current!.value = String(page + 1);
    notes = r.notes || tr("No notes", "（ノートなし）");
    const rendered: Diagnostic[] = r.warnings.map((m) => ({ rule: "layout/render-warning", layer: "layout", severity: "warn", page: page + 1, message: m }));
    list(rendered);
    return { svg, fonts: r.fonts, rendered };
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
    if (destroyed) return;
    if (!swiping) slides.cancel();
    // 読み込みに失敗した理由も画面の言語に合わせる。
    if (reset || fontLanguage !== document.documentElement.lang) {
      generation++;
      fontLanguage = document.documentElement.lang;
      fonts = renderer.ready(cur).catch(() => ({}));
    }
    const n = renderer.pageCount(cur);
    const next = Math.max(0, Math.min(n - 1, i));
    if (reset || next !== page) clearStrokes();
    if (!n) {
      slides.clear();
      count = 0;
      notes = mark = "";
      refs.num.current!.value = "";
      list([]);
      if (!swiping) report(0);
      return;
    }
    page = next;
    paint();
    if (syncHash) replacePageHash(page);
    // 書体がそろったら描き直し、使えない書体には印を出す（黙って代わりの書体で描かない。計画の「書体をそろえる」）。行の幅もブラウザーで測り、engine とずれたら知らせる
    const at = page, version = generation;
    void fonts.then((reasons) => {
      if (generation !== version || page !== at || !frame.isConnected) return; // 読み終える前にデッキ・ページが替わったか、閉じた
      settled = true;
      const { svg, fonts: used, rendered } = paint();
      const { bad, diagnostics: measured } = svg instanceof SVGSVGElement ? measurePageText(svg, used, reasons, at + 1) : {bad:Object.keys(reasons),diagnostics:[]};
      mark = bad.length ? tr(`Missing fonts: ${bad.join(", ")}`, `書体がない: ${bad.join("、")}`) : "";
      const found = [...rendered, ...measured];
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
  root.addEventListener("keydown", onKey, { signal });
  document.fonts.addEventListener("loadingdone", onFonts, { signal });
  listenPageLinks(pages, syncHash, (i) => show(i), signal);
  show(o.start ?? (syncHash ? pageFromHash() : undefined) ?? 0);
  if (o.autoFocus !== false) root.focus();
  return {
    show: (i) => show(i), next: () => show(page + 1), prev: () => show(page - 1),
    update(next) { // ライブの更新で変わったデッキを描き直す（増えた字の書体も取る）
      if (destroyed) return;
      assertSceneFormat(next.deck); settled = false;
      if (next.htmlPages || drawn.htmlPages) renderer = htmlRenderer(next) ?? o.renderer ?? own(next);
      else if (!o.renderer && (next.webFonts !== drawn.webFonts || !sameImages(next.images, drawn.images))) renderer = own(next);
      drawn = next; cur = next.deck; diagnostics = next.diagnostics ?? []; suppressed = next.suppressed ?? [];
      show(page, true);
    },
    get page() { return page; },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      abort.abort();
      generation++;
      slides.clear();
      drawSlides(root, null);
      root.replaceChildren();
      if (!hadClass) root.classList.remove("kumu-viewer");
      if (tabIndex === null) root.removeAttribute("tabindex");
      else root.setAttribute("tabindex", tabIndex);
    },
  };
}

function sameImages(a: Record<string, string> = {}, b: Record<string, string> = {}): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

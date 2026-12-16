import type { RenderedPage } from "@kumu/render/renderer";
import { parseSvg } from "@kumu/ui";

/** 払う間の隣のページや退出中のページを入れる層 */
function layer(): HTMLDivElement {
  const e = document.createElement("div");
  e.className = "kumu-viewer-layer";
  e.inert = true; // SVG 自体の inert は効かないので、HTML の親でフォーカスも止める（退出中のページのリンクへ Tab で入らない）
  return e;
}

import { htmlSlide } from "../html-slide.ts";
type PageElement = SVGSVGElement | HTMLElement;
function pageElement(r:RenderedPage): PageElement {
  const svg = r.html ? htmlSlide(r.html) : parseSvg(r.svg);
  svg.classList.add("kumu-viewer-page");
  return svg;
}

/** 表示中・隣・退出中の SVG をまとめて管理し、払いの途中で書体が届いても同じ位置で描き直す。 */
export function createSlideStage(
  { stage, pages, ink, ui, signal }: { stage: HTMLElement; pages: HTMLElement; ink: SVGSVGElement; ui: HTMLElement; signal: AbortSignal },
  controls: {
    canTurn(): boolean;
    panelVisible(): boolean;
    setPanelVisible(visible: boolean): void;
    renderPage(index: number): RenderedPage;
    turnTo(index: number): void;
    reportPage(): void;
  },
) {
  const frame = pages.parentElement!;
  let slide: PageElement | null = null, shownSvg: RenderedPage["html"] | string = "", page = 0, count = 0;
  // 左右に払うか、左右 30% を叩く・押すとページを送る。タッチで中央を叩くとパネルを出し入れする。縦長の画面ではページの上下の余白も叩けるよう、ページの外の stage で受ける。
  // パネルの上、メニューを閉じる叩き、レーザー・ペンの間、2 本目の指では送らない。マウスで引くのは字を選ぶ操作なので払いにしない（横の払いをブラウザーのスクロールに取られないよう、stage の touch-action は viewer.css で pan-y にする）
  let touch: { id: number; x: number; y: number; moved: boolean; direction: number; samples: { x: number; t: number }[]; panel: boolean } | null = null, drag = 0;
  const pointers = new Set<number>();
  const interactive = (target: EventTarget | null): boolean => target instanceof Element && (ui.contains(target) || !!target.closest("a[href]"));
  // 払う間はページを指について動かす（動かないと、払いを受けているか分からない）。離したら元に戻し、ずれを返す
  const letGo = (): number => { const dx = drag; drag = 0; if (slide) slide.style.transform = ""; ink.style.transform = ""; touch = null; return dx; };
  // 払う間は隣のページを横に並べて見せる（送るときの動きと同じ並び。隣が見えないと、ページだけが浮いて動く）
  let peek: { i: number; side: number; r: RenderedPage; svg: PageElement; layer: HTMLDivElement } | null = null;
  const dropPeek = (): void => { peek?.layer.remove(); peek = null; };
  const press = (e: PointerEvent): void => { pointers.add(e.pointerId); back(letGo()); };
  document.addEventListener("pointerdown", press, { capture: true, signal });
  stage.addEventListener("pointerdown", (e) => {
    touch = pointers.size === 1 && e.button === 0 && controls.canTurn() && count > 0 && !interactive(e.composedPath()[0] ?? e.target) ? { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, direction: 0, samples: [{ x: e.clientX, t: e.timeStamp }], panel: controls.panelVisible() } : null; // panel: 上の pointerup が隠す前に、出ていたか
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
    const dx = e.clientX - touch.x, i = page + (dx < 0 ? 1 : -1), end = i < 0 || i >= count;
    drag = end ? dx / 3 : dx; // 先のないほうへは重く動かし、送れないことを見せる
    slide.style.transform = ink.style.transform = `translateX(${drag}px)`;
    if (!dx || end || peek?.i !== i) dropPeek();
    if (dx && !end && !peek) paintPeek(i);
    if (peek) peek.svg.style.transform = `translateX(calc(${peek.side}% + ${drag}px))`;
  });
  // 外でマウスを離した場合も終える。複数指の後は、全員が離れるまで次の操作を始めない
  const release = (e: PointerEvent): void => { pointers.delete(e.pointerId); if (touch?.id === e.pointerId) back(letGo()); };
  document.addEventListener("pointerup", release, { signal });
  document.addEventListener("pointercancel", release, { signal });
  stage.addEventListener("pointerup", (e) => {
    if (touch?.id !== e.pointerId) return;
    const v = velocity(e), dx = e.clientX - touch.x, dy = e.clientY - touch.y, tapped = !touch.moved && Math.hypot(dx, dy) < 10, panel = touch.panel;
    const b = stage.getBoundingClientRect(), r = (e.clientX - b.left) / b.width, width = frame.getBoundingClientRect().width, moved = letGo();
    // Apple の予測停止位置と同じ考え方で、止めて離せば半幅、払えば直近の速度を加える。200ms はこのビューアーの調整値
    const projected = dx + v * 200;
    if (!controls.canTurn() || interactive(e.composedPath()[0] ?? e.target) || (e.pointerType === "mouse" && document.getSelection()?.isCollapsed === false)) return back(moved);
    if (e.pointerType !== "mouse" && width > 0 && Math.abs(dx) >= Math.max(40, width * 0.1) && projected * Math.sign(dx) >= width / 2 && Math.abs(dx) > Math.abs(dy)) turn(dx < 0 ? 1 : -1, moved);
    else if (tapped && (r < 0.3 || r > 0.7)) turn(r > 0.7 ? 1 : -1, moved);
    else { back(moved); if (tapped && e.pointerType !== "mouse") controls.setPanelVisible(!panel); }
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
    controls.turnTo(page + d); // 払う間に隣に見せていたページは、paint がそのまま入ってくるページにする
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
      controls.reportPage(); // ホストが操作しても、この送り方の動きをすべて取り消せるよう、設定後に知らせる
    }
  }

  function paintPeek(i: number): void {
    if (!slide) return;
    const r = controls.renderPage(i);
    if (!peek) {
      peek = { i, side: i > page ? 100 : -100, r, svg: pageElement(r), layer: layer() };
      peek.layer.append(peek.svg);
      slide.after(peek.layer);
    } else if ((peek.r.html ?? peek.r.svg) !== (r.html ?? r.svg)) {
      const svg = pageElement(r);
      peek.svg.replaceWith(svg);
      peek.svg = svg;
    }
    peek.r = r;
    Object.assign(peek.svg.style, { pointerEvents: "none", visibility: slide.style.visibility, transform: `translateX(calc(${peek.side}% + ${drag}px))` });
  }
  function paint(index: number, total: number, settled: boolean) {
    page = index;
    count = total;
    const ready = peek?.i === page ? peek : null, r = ready?.r ?? controls.renderPage(page);
    if ((r.html ?? r.svg) !== shownSvg) {
      const svg = ready?.svg ?? pageElement(r);
      if (ready) { peek = null; ready.layer.remove(); svg.style.transform = svg.style.pointerEvents = ""; }
      if (touch) svg.style.transform = `translateX(${drag}px)`;
      slide?.remove();
      pages.prepend(svg);
      slide = svg;
      shownSvg = r.html ?? r.svg;
    }
    if (slide) slide.style.visibility = settled ? "" : "hidden"; // 同じ SVG の更新でも、新しい書体がそろうまで見せない
    if (settled && peek) paintPeek(peek.i);
    return { svg: slide!, result: r };
  }
  function cancel() {
    letGo();
    dropPeek();
    stopTurn();
  }
  function clear() {
    cancel();
    slide?.remove();
    slide = null;
    shownSvg = "";
    count = 0;
  }
  return { paint, cancel, clear };
}

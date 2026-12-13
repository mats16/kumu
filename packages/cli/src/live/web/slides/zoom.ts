/** スライドの表示枠だけを伸縮し、はみ出した分は通常のスクロールで移動する。 */
export function slideZoom(area: HTMLElement, frame: HTMLElement, hideHover: () => void) {
  const controller = new AbortController(), options = { passive: false, signal: controller.signal };
  let scale = 1;
  function zoom(factor: number, x: number, y: number, toX = x, toY = y) {
    hideHover();
    const before = frame.getBoundingClientRect();
    const next = Math.max(0.25, Math.min(4, scale * factor)), ratio = next / scale;
    scale = next;
    area.style.setProperty("--slide-zoom", String(scale));
    area.style.overflow = scale > 1 ? "auto" : "";
    // 中央寄せとスクロールが切り替わるので、拡縮後の左上を測って指の下の点を合わせる。
    const after = frame.getBoundingClientRect();
    area.scrollBy(after.left + (x - before.left) * ratio - toX, after.top + (y - before.top) * ratio - toY);
  }

  area.addEventListener("wheel", (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? area.clientHeight : 1;
    zoom(Math.exp(-e.deltaY * unit / 100), e.clientX, e.clientY);
  }, options);

  let pinch: { x: number; y: number; distance: number } | undefined;
  const touch = (e: TouchEvent) => {
    if (e.touches.length !== 2) { pinch = undefined; return; }
    e.preventDefault();
    const a = e.touches[0]!, b = e.touches[1]!;
    const x = (a.clientX + b.clientX) / 2, y = (a.clientY + b.clientY) / 2;
    const distance = Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
    if (pinch) zoom(distance / pinch.distance, pinch.x, pinch.y, x, y);
    pinch = { x, y, distance };
  };
  for (const event of ["touchstart", "touchmove", "touchend", "touchcancel"] as const) area.addEventListener(event, touch, options);

  // macOS の Safari はトラックパッドのピンチを開始時からの累積倍率で通知する。
  let lastScale = 1;
  for (const event of ["gesturestart", "gesturechange", "gestureend"]) area.addEventListener(event, (e) => {
    e.preventDefault();
    const { scale, clientX, clientY } = e as MouseEvent & { scale: number };
    if (!pinch && event === "gesturechange") zoom(scale / lastScale, clientX, clientY);
    lastScale = event === "gesturechange" ? scale : 1;
  }, options);
  return () => controller.abort();
}

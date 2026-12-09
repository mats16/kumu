// kumu variants（静的比較 HTML）と kumu live（対話オーバーレイ）で共有する比較 UI コンポーネント。
// 厳格 CSP 準拠: innerHTML・eval・style 属性文字列を使わず、CSSOM と DOMParser のみで構築する。

export type CompareDiagnostic = {
  rule: string;
  severity: "error" | "warn";
  message: string;
  where?: string;
};

export type CompareItem = {
  id: string;
  label: string;
  description: string;
  svg: string;
  errors: number;
  warnings: number;
  deltaErrors?: number;
  deltaWarnings?: number;
  diagnostics: CompareDiagnostic[];
  value: unknown;
};

export type CompareData = {
  title?: string;
  target: string;
  file: string;
  pointer: string;
  page: number;
  original: CompareItem;
  variants: CompareItem[];
  rejected?: { id: string; label: string; error: string }[];
};

export type CompareMountOptions = {
  mode: "grid" | "single";
  overlay?: boolean;
  onAccept?: (item: CompareItem) => void;
  onDiscard?: () => void;
  onCopyTarget?: () => void;
  onAnnotate?: (item: CompareItem) => void;
  headerExtra?: HTMLElement;
};

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  css: Partial<CSSStyleDeclaration> = {},
  text = "",
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  Object.assign(node.style, css);
  if (text) node.textContent = text;
  return node;
}

export function parseSvg(svgText: string): SVGSVGElement {
  const doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
  const svg = document.importNode(doc.documentElement, true) as unknown as SVGSVGElement;
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "100%");
  Object.assign(svg.style, { display: "block", width: "100%", height: "100%" });
  svg.style.setProperty("text-spacing-trim", "space-all");
  return svg;
}

/** SVG 内の対象 pointer（およびその配下）に一致する全ノードを囲むハイライト枠を SVG 座標系へ足す。 */
function addTargetHighlight(svg: SVGSVGElement, pointer: string, file: string): SVGRectElement | null {
  if (!pointer) return null;
  const rootFile = svg.getAttribute("data-kumu-file") ?? "";
  const nodes = Array.from(svg.querySelectorAll<SVGGraphicsElement>("[data-kumu-path]")).filter((n) => {
    const p = n.getAttribute("data-kumu-path") ?? "";
    const f = n.getAttribute("data-kumu-file") ?? rootFile;
    if (file && f && f !== file) return false;
    return p === pointer || p.startsWith(`${pointer}/`);
  });
  if (!nodes.length) return null;
  // getBBox は DOM 接続後に確定するため、描画後に計算できるようプレースホルダ rect を返す
  const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  rect.setAttribute("fill", "rgba(59, 130, 246, 0.08)");
  rect.setAttribute("stroke", "#3b82f6");
  rect.setAttribute("stroke-width", "2.2");
  rect.setAttribute("stroke-dasharray", "6 4");
  rect.setAttribute("rx", "4");
  rect.style.pointerEvents = "none";
  svg.append(rect);
  requestAnimationFrame(() => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of nodes) {
      try {
        const b = n.getBBox();
        if (b.width <= 0 && b.height <= 0) continue;
        x0 = Math.min(x0, b.x);
        y0 = Math.min(y0, b.y);
        x1 = Math.max(x1, b.x + b.width);
        y1 = Math.max(y1, b.y + b.height);
      } catch { /* 非表示ノードは無視 */ }
    }
    if (Number.isFinite(x0)) {
      const pad = 4;
      rect.setAttribute("x", String(x0 - pad));
      rect.setAttribute("y", String(y0 - pad));
      rect.setAttribute("width", String(x1 - x0 + pad * 2));
      rect.setAttribute("height", String(y1 - y0 + pad * 2));
    } else {
      rect.remove();
    }
  });
  return rect;
}

function lintBadge(item: CompareItem, isOriginal: boolean): HTMLSpanElement {
  const delta = (d?: number) => (d === undefined || d === 0 ? "" : d < 0 ? ` (${d})` : ` (+${d})`);
  let text = "チェック済み", bg = "#243b32", color = "#9bd4b5";
  if (item.errors > 0) {
    text = `要修正 ${item.errors}${isOriginal ? "" : delta(item.deltaErrors)}`;
    bg = "#7f1d1d";
    color = "#fecaca";
  } else if (item.warnings > 0) {
    text = `確認 ${item.warnings}${isOriginal ? "" : delta(item.deltaWarnings)}`;
    bg = "#393327";
    color = "#d9bd82";
  } else if (!isOriginal && ((item.deltaErrors ?? 0) < 0 || (item.deltaWarnings ?? 0) < 0)) {
    const saved = Math.abs((item.deltaErrors ?? 0) + (item.deltaWarnings ?? 0));
    text = `lint OK (-${saved})`;
  }
  return el("span", {
    display: "inline-flex", alignItems: "center", padding: "3px 8px", borderRadius: "6px",
    fontSize: "11px", fontWeight: "600", background: bg, color, whiteSpace: "nowrap",
  }, text);
}

export function btn(text: string, onClick: () => void, primary = false): HTMLButtonElement {
  const b = el("button", {
    padding: "9px 13px", borderRadius: "9px", border: primary ? "1px solid #ead18c" : "1px solid #ffffff14",
    background: primary ? "#f0d58c" : "#ffffff08", color: primary ? "#28271f" : "#dedfdb", font: "550 12px system-ui, sans-serif",
    cursor: "pointer", whiteSpace: "nowrap", transition: "background .15s, border-color .15s", lineHeight: "1.3",
  }, text);
  b.type = "button";
  b.addEventListener("click", onClick);
  b.addEventListener("pointerenter", () => { b.style.background = primary ? "#f7e2ac" : "#ffffff12"; });
  b.addEventListener("pointerleave", () => { b.style.background = primary ? "#f0d58c" : "#ffffff08"; });
  return b;
}

/** 比較 UI を root にマウントし、キーボード操作とクリーンアップ関数を返す。 */
export function mountCompareUI(root: HTMLElement, data: CompareData, opts: CompareMountOptions): { destroy(): void; select(index: number): void; current(): CompareItem } {
  const all: CompareItem[] = [data.original, ...data.variants];
  let mode: "grid" | "single" = opts.mode;
  let active = all.length > 1 ? 1 : 0;
  let showHighlight = false;
  let detailsOpen = false;

  const wrap = el("div", {
    display: "flex", flexDirection: "column", height: "100%", width: "100%", boxSizing: "border-box",
    background: "#e8e9e5", color: "#e5e7eb",
    font: "13px/1.45 system-ui, -apple-system, sans-serif", overflow: "hidden",
  });

  // 上部ヘッダー
  const header = el("header", {
    display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap",
    padding: "10px 12px 10px 18px", margin: "16px 20px 0", borderRadius: "14px", background: "#202225", border: "1px solid #ffffff0d", flexShrink: "0", boxShadow: "0 4px 16px #1b1c1f12",
  });
  const left = el("div", { display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", minWidth: "0" });
  left.append(
    el("span", { fontSize: "10px", color: "#d9bd82", letterSpacing: "1.6px", fontWeight: "700" }, opts.overlay ? "KUMU / LIVE" : "KUMU / COMPARE"),
    el("strong", { fontSize: "13px", color: "#f1f1ec", fontWeight: "500" }, data.title ?? `ページ ${data.page} · レイアウト比較`),
    el("code", { color: "#91938f", fontSize: "11px", maxWidth: "28ch", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }, data.target),
  );
  if (opts.onCopyTarget) { const copy = btn("コピー", opts.onCopyTarget); copy.title = data.target; left.append(copy); }

  const right = el("div", { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" });
  const modeBtn = btn("", () => { mode = mode === "grid" ? "single" : "grid"; render(); });
  const hlBtn = btn("", () => { showHighlight = !showHighlight; render(); });
  right.append(modeBtn);
  if (data.pointer) right.append(hlBtn);
  if (opts.onDiscard) right.append(btn("閉じる (Esc)", opts.onDiscard));
  header.append(left, right);

  const main = el("main", { flex: "1", minHeight: "0", overflow: "auto", padding: "24px clamp(16px, 4vw, 64px)" });
  const footer = el("div", { flexShrink: "0", margin: "0 20px 18px", borderRadius: "16px", background: "#202225", border: "1px solid #ffffff12", padding: "10px 12px", boxShadow: "0 12px 32px #1b1c1f22" });
  wrap.append(header, main, footer);
  root.replaceChildren(wrap);

  function render(): void {
    modeBtn.textContent = mode === "grid" ? "一枚ずつ (G)" : "並べて比較 (G)";
    hlBtn.textContent = showHighlight ? "選択範囲を隠す (H)" : "選択範囲 (H)";
    main.replaceChildren();
    footer.replaceChildren();
    if (mode === "grid") renderGrid();
    else renderSingle();
    if (opts.headerExtra) footer.append(opts.headerExtra);
    footer.style.display = footer.childElementCount ? "block" : "none";
    if (data.rejected?.length) {
      const box = el("div", { marginTop: "14px", padding: "10px 12px", borderRadius: "8px", background: "#2a1b1b", border: "1px solid #7f1d1d", fontSize: "12px" });
      box.append(el("div", { fontWeight: "600", color: "#fca5a5", marginBottom: "4px" }, `コンパイル不可のため除外された案 (${data.rejected.length})`));
      for (const r of data.rejected) box.append(el("div", { color: "#fecaca" }, `• ${r.id} (${r.label}): ${r.error}`));
      main.append(box);
    }
  }

  function renderGrid(): void {
    const grid = el("div", {
      display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 420px), 1fr))", gap: "14px",
      maxWidth: "1520px", margin: "0 auto",
    });
    all.forEach((item, idx) => {
      const isOrig = idx === 0;
      const isSelected = idx === active;
      const card = el("section", {
        display: "flex", flexDirection: "column", background: "#1d2026", borderRadius: "10px",
        border: isSelected ? "2px solid #d8bd78" : "2px solid #2e333c", overflow: "hidden",
      });
      const head = el("div", {
        display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px",
        padding: "8px 12px", borderBottom: "1px solid #2a2f38",
      });
      const titleBox = el("div", { minWidth: "0" });
      titleBox.append(
        el("div", { fontWeight: "600", fontSize: "13px", color: "#f8fafc" }, isOrig ? "0: Original（現在）" : `${idx}: ${item.label}`),
        ...(item.description ? [el("div", { fontSize: "11px", color: "#9ca3af", marginTop: "1px" }, item.description)] : []),
      );
      head.append(titleBox, lintBadge(item, isOrig));

      const frame = el("div", {
        position: "relative", width: "100%", aspectRatio: "16 / 9", background: "#fff", cursor: "pointer",
      });
      const svg = parseSvg(item.svg);
      frame.append(svg);
      if (showHighlight) addTargetHighlight(svg, data.pointer, data.file);
      frame.addEventListener("click", () => { active = idx; mode = "single"; render(); });

      const foot = el("div", {
        display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px",
        padding: "8px 12px", background: "#181b20", borderTop: "1px solid #2a2f38",
      });
      foot.append(el("span", { fontSize: "11px", color: "#9ca3af" }, `ID: ${item.id}`));
      const actions = el("div", { display: "flex", gap: "6px" });
      actions.append(btn("拡大比較", () => { active = idx; mode = "single"; render(); }));
      if (opts.onAnnotate) actions.append(btn("コメント・手書き", () => opts.onAnnotate!(item)));
      if (!isOrig && opts.onAccept) actions.append(btn("この案を反映", () => opts.onAccept!(item), true));
      foot.append(actions);

      card.append(head, frame, foot);
      grid.append(card);
    });
    main.append(grid);
  }

  function renderSingle(): void {
    const item = all[active] ?? all[0]!;
    const isOrig = active === 0;
    const container = el("div", { display: "flex", flexDirection: "column", gap: "16px", maxWidth: "1440px", margin: "0 auto", height: "100%" });

    // 切替タブ
    const tabs = el("div", { display: "flex", alignItems: "center", gap: "4px", overflowX: "auto", padding: "2px", minWidth: "0", flex: "1" });
    all.forEach((it, idx) => {
      const sel = idx === active;
      const t = el("button", {
        display: "inline-flex", alignItems: "center", gap: "8px", padding: "9px 12px", borderRadius: "9px",
        border: "1px solid " + (sel ? "#ffffff20" : "transparent"), background: sel ? "#3b3e40" : "transparent",
        color: sel ? "#f4f3ed" : "#9b9e9a", font: "500 12px system-ui, sans-serif", cursor: "pointer", whiteSpace: "nowrap",
      });
      t.type = "button";
      t.setAttribute("aria-pressed", String(sel));
      t.title = it.label;
      t.append(el("span", { color: sel ? "#edd496" : "#696d69", fontSize: "10px" }, String(idx)), el("span", { maxWidth: "180px", overflow: "hidden", textOverflow: "ellipsis" }, idx === 0 ? "元の状態" : it.label));
      t.addEventListener("click", () => { active = idx; render(); });
      tabs.append(t);
    });

    // 説明＋反映ボタン行
    const meta = el("div", { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px", flexWrap: "wrap" });
    meta.append(el("div", { fontSize: "11px", color: "#969b96", flex: "1", minWidth: "120px" }, item.description || (isOrig ? "現在のソース" : item.label)));
    const acts = el("div", { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" });
    if (opts.onAnnotate) acts.append(btn("コメント・手書き", () => opts.onAnnotate!(item)));
    acts.append(btn(detailsOpen ? "詳細を閉じる" : "詳細", () => { detailsOpen = !detailsOpen; render(); }), lintBadge(item, isOrig));
    if (!isOrig && opts.onAccept) acts.append(btn("この案を採用", () => opts.onAccept!(item), true));
    const navigation = el("div", { display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" });
    navigation.append(tabs, acts);
    footer.append(navigation, meta);

    // スライド本体
    const stage = el("div", {
      display: "flex", alignItems: "center", justifyContent: "center", flex: "1", minHeight: "180px",
    });
    const frame = el("div", {
      position: "relative", width: "100%", maxWidth: "min(1200px, calc((100dvh - 310px) * 16 / 9))", aspectRatio: "16 / 9", background: "#fff",
      borderRadius: "3px", overflow: "hidden", boxShadow: "0 18px 48px #2025201a, 0 1px 4px #2025201a",
    });
    const svg = parseSvg(item.svg);
    frame.append(svg);
    if (showHighlight) addTargetHighlight(svg, data.pointer, data.file);
    stage.append(frame);
    container.append(stage);

    // lint・JSON 差分詳細
    if (detailsOpen) {
      const panel = el("div", { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", background: "#1d2026", border: "1px solid #2e333c", borderRadius: "8px", padding: "12px" });
      const lintCol = el("div", {});
      lintCol.append(el("div", { fontWeight: "600", marginBottom: "6px", fontSize: "12px" }, `このページの lint (${item.diagnostics.length} 件)`));
      const lintPre = el("pre", { margin: "0", fontSize: "11px", color: "#cbd5e1", whiteSpace: "pre-wrap", maxHeight: "220px", overflow: "auto" },
        item.diagnostics.length
          ? item.diagnostics.map((d) => `${d.severity === "error" ? "要修正" : "要確認"} [${d.rule}] ${d.message}${d.where ? ` (${d.where})` : ""}`).join("\n")
          : "指摘なし");
      lintCol.append(lintPre);

      const jsonCol = el("div", {});
      jsonCol.append(el("div", { fontWeight: "600", marginBottom: "6px", fontSize: "12px" }, isOrig ? "現在の JSON" : `置換後の JSON (${item.id})`));
      const jsonPre = el("pre", { margin: "0", fontSize: "11px", color: "#93c5fd", whiteSpace: "pre-wrap", maxHeight: "220px", overflow: "auto" }, JSON.stringify(item.value, null, 2));
      jsonCol.append(jsonPre);

      panel.append(lintCol, jsonCol);
      container.append(panel);
    }
    main.append(container);
  }

  const onKey = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key >= "0" && e.key <= "9") {
      const idx = Number(e.key);
      if (idx < all.length) { active = idx; mode = "single"; render(); e.preventDefault(); }
    } else if (e.key === "[") {
      active = (active - 1 + all.length) % all.length;
      mode = "single";
      render();
      e.preventDefault();
    } else if (e.key === "]") {
      active = (active + 1) % all.length;
      mode = "single";
      render();
      e.preventDefault();
    } else if (e.key === "g" || e.key === "G") {
      mode = mode === "grid" ? "single" : "grid";
      render();
      e.preventDefault();
    } else if ((e.key === "h" || e.key === "H") && data.pointer) {
      showHighlight = !showHighlight;
      render();
      e.preventDefault();
    } else if (e.key === "Escape" && opts.onDiscard) {
      opts.onDiscard();
      e.preventDefault();
    }
  };
  window.addEventListener("keydown", onKey, true);
  render();
  return {
    current() { return all[active]!; },
    select(index: number) { if (index >= 0 && index < all.length) { active = index; render(); } },
    destroy() { window.removeEventListener("keydown", onKey, true); },
  };
}

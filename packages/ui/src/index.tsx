// kumu の画面（スライドと Canvas の live、kumu variants、選択画面）が共有する部品。API・SSE・原稿の形は知らず、props で受け取る。
// 厳しい CSP（style 属性の文字列なし・innerHTML なし）で動くよう、見た目は class と CSS の変数（tokens.css・ui.css）で付ける。
import { render, type ButtonHTMLAttributes, type ComponentChild, type ComponentChildren, type Ref, type SVGAttributes } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { tr } from "./i18n.ts";

export { tr };

export const SERVICE_ICON = {
  slides: "M7 4h13a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM2 8v10a2 2 0 0 0 2 2h14M9 9h5M9 12.5h9",
  canvas: "M6 3.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM18 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM9 15.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8.3 7.2l7.3.4M7 8.4l1.4 7.2M16.5 10l-5.6 6.4",
  docs: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h6",
};

export function Icon({ d, size = 18, fill = false, class: cls = "" }: { d: string; size?: number; fill?: boolean; class?: string }) {
  return (
    <svg class={`kumu-icon ${cls}`} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path d={d} fill={fill ? "currentColor" : "none"} stroke={fill ? "none" : "currentColor"} stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  );
}

type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "class"> & { primary?: boolean; class?: string };

export function Button({ primary, class: cls = "", children, ...rest }: ButtonProps) {
  return <button type="button" class={`kumu-btn${primary ? " kumu-btn-primary" : ""} ${cls}`} {...rest}>{children}</button>;
}

/** children はアイコンの後ろに足す（ペンの色の帯など） */
export function IconButton({ d, label, class: cls = "", size = 20, fill = false, children, ...rest }: ButtonProps & { d: string; label: string; size?: number; fill?: boolean }) {
  return <button type="button" class={`kumu-icon-btn ${cls}`} title={label} aria-label={label} {...rest}><Icon d={d} size={size} fill={fill} />{children}</button>;
}

export function Spinner({ children }: { children?: ComponentChildren }) {
  return <div class="kumu-spinner" role="status"><span class="kumu-ring" />{children}</div>;
}

export type FeedbackState = "queued" | "received" | "completed";

/** Agent に送った指示の状態（受信待ち → 受信 → 完了）。error があればそれを出す */
export function FeedbackStatus({ status, error }: { status?: FeedbackState; error?: string }) {
  const FEEDBACK_TEXT = { queued: tr("Waiting for agent", "Agent の受信待ち"), received: tr("Received by agent", "Agent が受信しました"), completed: tr("Completed by agent", "Agent が処理を完了しました") };
  const text = error || (status ? FEEDBACK_TEXT[status] : "");
  return (
    <span class={`kumu-feedback${error ? " kumu-error-text" : ""}`} role="status" title={status === "queued" && !error ? tr("Ask the agent in chat to receive live feedback.", "チャットで Live Mode の指示を受信するよう Agent に伝えてください") : undefined}>
      {text}
    </span>
  );
}

/** Agent への指示の入力欄。Enter で送り、Shift+Enter で改行する。変換を確定する Enter は送らない（Safari は isComposing を外して keyCode 229 を返す）。
 * 本文と添付が両方空のときと送信中は、送信ボタンを押せない。高さは中身に合わせる。 */
export function PromptBox({ value, onInput, onSend, sending = false, readOnly, placeholder, label = tr("Instructions for the agent", "Agent への指示"), sendLabel = tr("Send to agent", "Agent に送信"), maxLength = 8000, children, controls, attachments, class: cls = "" }: {
  value: string; onInput: (v: string) => void; onSend: () => void; sending?: boolean; readOnly?: boolean; placeholder?: string; label?: string; sendLabel?: string; maxLength?: number; children?: ComponentChildren; controls?: ComponentChildren; attachments?: ComponentChildren; class?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const t = ref.current!;
    t.style.height = "auto";
    if (value) t.style.height = `${Math.min(t.scrollHeight, 160)}px`;
  }, [value]);
  const disabled = sending || (!value.trim() && !attachments);
  return (
    <form class={`kumu-prompt ${cls}`} aria-label={label} onSubmit={(e) => { e.preventDefault(); if (!disabled) onSend(); }}>
      {children}
      <div class="kumu-prompt-row">
        {attachments}
        <textarea ref={ref} readOnly={readOnly} rows={1} value={value} placeholder={placeholder} aria-label={label} maxLength={maxLength} class={value ? "" : "kumu-prompt-empty"}
          onInput={(e) => onInput(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); e.currentTarget.form!.requestSubmit(); }
          }} />
        {controls}
        <button type="submit" class="kumu-prompt-send" disabled={disabled} title={sendLabel} aria-label={sendLabel}><Icon d="M12 19V5M6 11l6-6 6 6" /></button>
      </div>
    </form>
  );
}

export type LintCounts = { errors: number; warnings: number; deltaErrors?: number; deltaWarnings?: number };

/** 案の点検の件数。元の状態は差を出さない */
export function lintText(item: LintCounts, original: boolean): string {
  const delta = (d?: number) => (!d ? "" : d < 0 ? ` (${d})` : ` (+${d})`);
  if (item.errors > 0) return `${tr("Errors", "要修正")} ${item.errors}${original ? "" : delta(item.deltaErrors)}`;
  if (item.warnings > 0) return `${tr("Warnings", "確認")} ${item.warnings}${original ? "" : delta(item.deltaWarnings)}`;
  const saved = -((item.deltaErrors ?? 0) + (item.deltaWarnings ?? 0));
  return !original && saved > 0 ? `lint OK (-${saved})` : tr("Checked", "チェック済み");
}

export function LintBadge({ item, original, class: cls = "" }: { item: LintCounts; original: boolean; class?: string }) {
  const tone = item.errors > 0 ? "error" : item.warnings > 0 ? "warn" : "ok";
  return <span class={`kumu-lint kumu-lint-${tone} ${cls}`}>{lintText(item, original)}</span>;
}

export type DiagnosticLine = { severity: string; rule: string; message: string; where?: string; page?: number };

export const diagnosticLine = (d: DiagnosticLine): string =>
  `${d.severity === "error" ? tr("Error", "要修正") : tr("Warning", "要確認")} [${d.rule}] ${d.page === 0 ? tr("Deck: ", "デッキ: ") : ""}${d.message}${d.where ? tr(` (${d.where})`, `（${d.where}）`) : ""}`;

export function DiagnosticList({ items, class: cls = "" }: { items: DiagnosticLine[]; class?: string }) {
  return <pre class={`kumu-diagnostics ${cls}`}>{items.map(diagnosticLine).join("\n") || tr("No findings", "指摘なし")}</pre>;
}

/** SVG の文字列を XML として読んで入れる（innerHTML を使わない）。中は Preact に比べさせない。
 * highlight を渡すと、その場所（とその中）の図形を囲む点線の枠を足す */
export function SvgView({ svg, highlight, class: cls = "" }: { svg: string; highlight?: { file: string; pointer: string } | null; class?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = parseSvg(svg);
    ref.current!.replaceChildren(node);
    if (highlight?.pointer) addHighlight(node, highlight.pointer, highlight.file);
  }, [svg, highlight?.file, highlight?.pointer]);
  return <div ref={ref} class={`kumu-svg ${cls}`} />;
}

export function parseSvg(text: string): SVGSVGElement {
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  const svg = document.importNode(doc.documentElement, true) as unknown as SVGSVGElement;
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "100%");
  svg.classList.add("kumu-svg-page");
  return svg;
}

/** pointer（とその中）を指す図形 */
export function nodesAt(svg: SVGSVGElement, pointer: string, file: string): SVGGraphicsElement[] {
  const rootFile = svg.getAttribute("data-kumu-file") ?? "";
  return Array.from(svg.querySelectorAll<SVGGraphicsElement>("[data-kumu-path]")).filter((n) => {
    const p = n.getAttribute("data-kumu-path") ?? "", f = n.getAttribute("data-kumu-file") ?? rootFile;
    if (file && f && f !== file) return false;
    return pointer === "" || p === pointer || p.startsWith(`${pointer}/`);
  });
}

function addHighlight(svg: SVGSVGElement, pointer: string, file: string): void {
  const nodes = nodesAt(svg, pointer, file);
  if (!nodes.length) return;
  const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  rect.setAttribute("class", "kumu-highlight");
  svg.append(rect);
  // getBBox は描いたあとに決まる
  requestAnimationFrame(() => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of nodes) {
      try {
        const b = n.getBBox();
        if (b.width <= 0 && b.height <= 0) continue;
        x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.width); y1 = Math.max(y1, b.y + b.height);
      } catch { /* 描かない図形は除く */ }
    }
    if (!Number.isFinite(x0)) { rect.remove(); return; }
    const pad = 4;
    for (const [k, v] of Object.entries({ x: x0 - pad, y: y0 - pad, width: x1 - x0 + pad * 2, height: y1 - y0 + pad * 2, rx: 4 })) rect.setAttribute(k, String(v));
  });
}

export type PenPoint = { x: number; y: number };
export type PenStroke = { points: PenPoint[]; color?: string };

/** ページの上に線を描く層（viewer のペン、比較の注釈）。点はページの幅・高さに対する 0〜1 の比で持ち、viewBox（width × height）に描くので、表示の大きさが変わっても線がずれない。
 * 線は最初の子の g に入れ、children（レーザーの点、コメントの印）はその後ろに描く。色と太さを省いた線は CSS で決める */
export function PenLayer({ width, height, strokes, strokeWidth, svgRef, class: cls = "", children, ...rest }: Omit<SVGAttributes<SVGSVGElement>, "class" | "width" | "height"> & {
  width: number; height: number; strokes: PenStroke[]; strokeWidth?: number; svgRef?: Ref<SVGSVGElement>; class?: string;
}) {
  return (
    <svg ref={svgRef} class={`kumu-pen ${cls}`} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" {...rest}>
      <g>{strokes.map((s, i) => <polyline key={i} points={s.points.map((p) => `${(p.x * width).toFixed(1)},${(p.y * height).toFixed(1)}`).join(" ")} stroke={s.color} stroke-width={strokeWidth} />)}</g>
      {children}
    </svg>
  );
}

/** 命令的なコード（SDK の入口や移行中の画面）から部品を埋め込む */
export function mount(el: HTMLElement, vnode: ComponentChild): { update(vnode: ComponentChild): void; destroy(): void } {
  render(vnode, el);
  return { update: (next) => render(next, el), destroy: () => render(null, el) };
}

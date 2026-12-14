import type { CanvasLayout } from "@kumu/core/canvas";
import { tr } from "./i18n.ts";
import type { ButtonHTMLAttributes, ComponentChildren } from "preact";

export { tr };
export { DiagnosticList, diagnosticLine, LintBadge, lintText } from "./diagnostics.tsx";
export { SvgView, parseSvg, nodesAt, PenLayer, type PenPoint, type PenStroke } from "./svg.tsx";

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

export function CanvasLayoutButtons({ layout, direction, changing, change }: CanvasLayout & {
  changing: boolean;
  change(layout: CanvasLayout["layout"], direction?: CanvasLayout["direction"]): void;
}) {
  const map = layout === "mindmap", down = direction === "down";
  return (
    <div class="kumu-canvas-layout" role="group" aria-label={tr("Canvas layout", "Canvas のレイアウト")}>
      <div class="kumu-canvas-layout-toggle">
        <IconButton d="M9 9h6v6H9zM9 12H7Q5 12 5 9V5H2m7 7H7q-2 0-2 3v4H2m13-7h2q2 0 2-3V5h3m-7 7h2q2 0 2 3v4h3" label={tr("Mind map", "マインドマップ")} aria-pressed={map} disabled={changing} onClick={() => change("mindmap")} />
        <IconButton d="M2 9h6v6H2zM16 9h6v6h-6zM8 12h7m-3-3 3 3-3 3" label={tr("Flow", "フロー")} aria-pressed={!map} disabled={changing} onClick={() => change("flow")} />
      </div>
      <IconButton data-direction={direction} d={down ? "M12 3v18m-7-7 7 7 7-7" : "M3 12h18m-7-7 7 7-7 7"} disabled={map || changing}
        label={map ? tr("Direction applies to flow only", "方向はフローでのみ変更できます") : down ? tr("Flow down · switch to right", "縦方向から横方向に切り替え") : tr("Flow right · switch to down", "横方向から縦方向に切り替え")}
        onClick={() => change("flow", down ? "right" : "down")} />
    </div>
  );
}

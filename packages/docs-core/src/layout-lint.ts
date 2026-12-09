// ローカルの改ページは見積もりなので、配置の指摘はすべて warn とする。
import type { SceneDeck, SceneNode } from "@kumu/core/scene";
import { RULES, type Diagnostic } from "./lint.ts";

export function lintDocumentLayout(scene: SceneDeck<"resolved">, margins: { tb: number; lr: number }): Diagnostic[] {
  const out: Diagnostic[] = [], { w, h } = scene.pageSize;
  const bottom = h - margins.tb, available = h - 2 * margins.tb;
  const hit = (rule: string, page: number, message: string, node?: SceneNode) => out.push({ rule, severity: "warn", label: RULES[rule]!.label, page, message: `p.${page}: ${message}`, origin: node?.origin });
  scene.pages.forEach((page, i) => {
    if (page.pageLayout === "cover") return;
    const nodes = page.nodes.filter((n) => !(n.kind === "text" && n.footer));
    let end = margins.tb;
    for (const n of nodes) {
      if (!("rect" in n)) continue;
      const r = n.rect; end = Math.max(end, r.y + r.h);
      if (r.x < margins.lr - 1 || r.x + r.w > w - margins.lr + 1 || r.y + r.h > bottom + 1)
        hit("layout/page-overflow", i + 1, "本文領域からはみ出す。図を縮めるか、長い行・表を分ける", n);
    }
    const last = nodes.at(-1);
    if (last?.id.startsWith("heading_")) hit("layout/page-heading", i + 1, "見出しの後に本文がない。後続の本文と同じページに置く", last);
    if (i < scene.pages.length - 1 && page.pageLayout !== "document-break" && nodes.length && bottom - end > available * 0.4)
      hit("layout/page-gap", i + 1, "ページ下に大きな空きがある。次の図表の大きさや改ページ位置を確認する", last);
  });
  return out;
}

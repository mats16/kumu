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
        hit("layout/page-overflow", i + 1, "Content overflows the text area. Shrink the figure or split long lines or tables.", n);
    }
    const last = nodes.at(-1);
    if (last?.id.startsWith("heading_")) hit("layout/page-heading", i + 1, "No body text follows the heading on this page. Keep the heading with the following text.", last);
    if (i < scene.pages.length - 1 && page.pageLayout !== "document-break" && nodes.length && bottom - end > available * 0.4)
      hit("layout/page-gap", i + 1, "Large gap at the bottom of the page. Check the next figure or table size and the page break.", last);
  });
  return out;
}

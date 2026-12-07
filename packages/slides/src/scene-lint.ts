// SceneDeck<"resolved"> を直接点検する Lint（node.origin から正規表現逆引きなしで正確な位置を返す）。
import { rootOrigin, type SourceOrigin } from "@kumu/core/origin";
import { assertSceneFormat, shapeTextFrame, TEXT_X, type SceneDeck, type SceneNode, type TextNode } from "@kumu/core/scene";
import { scan, TEXT_RULES as CORE_RULES } from "@kumu/core/textlint";
import { COPYRIGHT_PT } from "./consts.ts";
import { RULES, type Diagnostic, type RuleId } from "./lint.ts";

const MIN_PT = 11;

function nodeText(node: TextNode<"resolved">): string {
  return node.paragraphs.map((p) => p.runs.map((r) => r.text).join("")).join("\n");
}

function originFields(origin: SourceOrigin | undefined): Pick<Diagnostic, "origin" | "path" | "file"> {
  if (!origin) return {};
  const base = rootOrigin(origin);
  return { origin, path: base.pointer, ...(base.file !== undefined ? { file: base.file } : {}) };
}

/** SceneDeck<"resolved"> の全ページ・全ノードを点検する。 */
export function lintScene(deck: SceneDeck<"resolved">, opts: { copyright?: string } = {}): Diagnostic[] {
  assertSceneFormat(deck);
  const out: Diagnostic[] = [...(deck.diagnostics as Diagnostic[])];
  const { w: pageW, h: pageH } = deck.pageSize;
  const _copyright = opts.copyright ?? deck.copyright;
  void _copyright;

  const hit = (rule: RuleId, page: number, message: string, objectId?: string, origin?: SourceOrigin): void => {
    const r = RULES[rule];
    out.push({
      rule,
      layer: r.layer,
      severity: r.severity,
      page,
      message,
      ...(objectId ? { objectId } : {}),
      ...originFields(origin),
      ...("estimate" in r && r.estimate ? { estimate: true } : {}),
    });
  };

  const inspectNode = (node: SceneNode<"resolved">, pageNum: number): void => {
    if (node.kind === "group") {
      for (const child of node.children) inspectNode(child, pageNum);
      return;
    }
    if ("rect" in node) {
      const { x, y, w, h } = node.rect;
      if (x < -1 || y < -1 || x + w > pageW + 1 || y + h > pageH + 1) {
        hit("layout/off-page", pageNum, `要素 ${node.id} がページの外にはみ出している（${x.toFixed(1)}, ${y.toFixed(1)}, ${w.toFixed(1)}×${h.toFixed(1)} pt）`, node.id, node.origin);
      }
    }
    if (node.kind === "text") {
      const raw = nodeText(node);
      if (!node.footer) {
        for (const [id, excerpt] of scan(raw, CORE_RULES.map((r) => [r.id, r.rx] as const))) {
          hit(`json/${id}` as RuleId, pageNum, `${excerpt}`, node.id, node.origin);
        }
      }
      const frame = shapeTextFrame(node.shapeType, node.rect, node.insetX ?? TEXT_X, node.insetY ?? 7.2);
      if (node.textHeight !== undefined && node.textHeight > frame.h + 1) {
        hit("layout/text-overflow", pageNum, `文字の高さ（${node.textHeight.toFixed(1)} pt）が枠の高さ（${frame.h.toFixed(1)} pt）を超える`, node.id, node.origin);
      }
      for (const p of node.paragraphs) {
        for (const r of p.runs) {
          if (!r.text.trim()) continue;
          if (node.footer) {
            if (r.fontSize < COPYRIGHT_PT) hit("layout/copyright-size", pageNum, `著作権表示が ${r.fontSize}pt（${COPYRIGHT_PT}pt 以上）`, node.id, node.origin);
          } else if (r.fontSize < MIN_PT) {
            hit("layout/min-size", pageNum, `文字の大きさ ${r.fontSize}pt が ${MIN_PT}pt 未満`, node.id, node.origin);
          }
        }
      }
    }
  };

  deck.pages.forEach((page, i) => {
    const pageNum = i + 1;
    for (const n of page.nodes) inspectNode(n, pageNum);
  });

  return out;
}

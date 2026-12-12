import { FONT } from "@kumu/core/brand";
import { runWeight, type ResolvedTextLine, type SceneDeck, type SceneNode, type TextParagraph } from "@kumu/core/scene";
import { fontUsage } from "./webfonts.ts";

/** 描画に使う書体・太さ（"Noto Sans JP:700"）→ 文字集合。layout は、描かなくても行確定で測る空白を含む。ノートは含めない */
export function pageFontNeeds(scene: SceneDeck, purpose: "draw" | "layout" = "draw"): Map<string, Set<string>> {
  const { out, add } = fontUsage();
  const walkParas = (ps: readonly TextParagraph[], visible: boolean): void => {
    for (const p of ps) {
      for (const r of p.runs) if (r.text.length) add(r.fontFamily || FONT, runWeight(r), r.text);
      if (visible && p.bulletLabel !== undefined) {
        const first = p.runs.find((r) => r.text.length), r = first && !/^[\n\v]/.test(first.text) ? first : undefined;
        add(r?.fontFamily || FONT, r ? runWeight(r) : 400, p.bulletLabel);
      }
    }
  };
  const walkText = (ps: readonly TextParagraph[], lines?: readonly ResolvedTextLine[]): void => {
    // drawLines は空白だけのブロック・セルを描かないが、未確定の行は wrapRuns が空白も測る。
    if (scene.textLayout !== "resolved" || !lines) {
      const visible = ps.some((p) => p.runs.some((r) => r.text.trim()));
      if (purpose === "layout" || visible) walkParas(ps, visible);
      return;
    }
    if (!lines.some((l) => l.pieces.some((p) => p.text.trim()))) return;
    for (const line of lines) {
      for (const piece of line.pieces) if (piece.text.length) add(piece.fontFamily, piece.weight, piece.text);
      if (line.first && line.bulletLabel !== undefined) add(line.pieces[0]?.fontFamily ?? FONT, line.pieces[0]?.weight ?? 400, line.bulletLabel);
    }
  };
  const walkNode = (n: SceneNode): void => {
    if (n.kind === "text") walkText(n.paragraphs, n.lines);
    else if (n.kind === "table") for (const cell of n.cells) walkText(cell.paragraphs, cell.lines);
    else if (n.kind === "group") for (const c of n.children) walkNode(c);
  };
  scene.pages.forEach((p, idx) => {
    for (const n of p.backgroundNodes ?? []) walkNode(n);
    for (const n of p.nodes) walkNode(n);
    for (const n of p.overlayNodes ?? []) walkNode(n);
    if (p.footer === false) return;
    if (scene.copyright) add(scene.font || FONT, 400, scene.copyright);
    if (idx > 0 && scene.pageNumbers !== false) add(scene.font || FONT, 400, String(idx + 1));
  });
  return out;
}

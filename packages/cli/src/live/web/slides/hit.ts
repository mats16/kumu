// ページの SVG のどこを指したかを、原稿の要素（ファイルと JSON の場所）に直す。
import { nodesAt } from "@kumu/ui";

export type Target = { file: string; pointer: string };
export const targetName = (t: Target) => `${t.file.split(/[\\/]/).pop() ?? t.file}#${t.pointer}`;

/** 要素の枠。ページの幅・高さに対する割合なので、窓の大きさが変わっても使える */
type Box = Target & { x0: number; y0: number; x1: number; y1: number };

export function unionRect(svg: SVGSVGElement, pointer: string, file: string): DOMRect | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of nodesAt(svg, pointer, file)) {
    const r = n.getBoundingClientRect();
    if (r.width <= 0 && r.height <= 0) continue;
    x0 = Math.min(x0, r.left); y0 = Math.min(y0, r.top); x1 = Math.max(x1, r.right); y1 = Math.max(y1, r.bottom);
  }
  return Number.isFinite(x0) ? new DOMRect(x0, y0, x1 - x0, y1 - y0) : null;
}

/** グラフの棒などデータの行にも場所が付くので、いちばん近い要素（type を持つオブジェクト）に上げる */
export function snap(elements: Set<string> | undefined, pointer: string): string {
  if (!elements) return pointer;
  for (let p = pointer; ; p = p.slice(0, p.lastIndexOf("/"))) if (elements.has(p) || !p) return p;
}

/** files[file] はそのファイルの要素の場所（GET /api/inspect の elements）。まだ知らないファイルは選ばせない */
export function createPicker(svg: SVGSVGElement, frame: HTMLElement, elementsOf: Map<string, Set<string>>) {
  const rootFile = svg.getAttribute("data-kumu-file") ?? "";
  let boxes: Box[] | null = null;
  const hit = (target: EventTarget | null): (Target & { root: boolean }) | null => {
    if (!(target instanceof Element) || !svg.contains(target)) return null;
    const node = target.closest("[data-kumu-path]");
    if (!node) return null;
    const file = node.getAttribute("data-kumu-file") || rootFile;
    return file ? { file, pointer: node.getAttribute("data-kumu-path") ?? "", root: node === svg } : null;
  };
  const elementBoxes = (): Box[] => {
    if (boxes) return boxes;
    const c = frame.getBoundingClientRect(), seen = new Set<string>();
    boxes = [];
    for (const n of Array.from(svg.querySelectorAll("[data-kumu-path]"))) {
      const file = n.getAttribute("data-kumu-file") || rootFile, set = elementsOf.get(file);
      if (!set) continue;
      // row のように自分の図形を持たない要素も、すき間で選べるよう候補に入れる
      for (let pointer = snap(set, n.getAttribute("data-kumu-path") ?? ""); ; pointer = pointer.slice(0, pointer.lastIndexOf("/"))) {
        if (set.has(pointer) && !seen.has(`${file}#${pointer}`)) {
          seen.add(`${file}#${pointer}`);
          const r = unionRect(svg, pointer, file);
          if (r) boxes.push({ file, pointer, x0: (r.left - c.left) / c.width, y0: (r.top - c.top) / c.height, x1: (r.right - c.left) / c.width, y1: (r.bottom - c.top) / c.height });
        }
        if (!pointer) break;
      }
    }
    return boxes;
  };
  return {
    /** 一覧が届いたら枠を測り直す */
    reset() { boxes = null; },
    /** 図形の上なら、その図形のいちばん近い要素。図形のないすき間なら、その点を含むいちばん小さい要素。どちらもなければページ */
    pick(e: MouseEvent, keepField = false): (Target & { root: boolean }) | null {
      const h = hit(e.target);
      // 表紙のタイトルなどは案の比較ではページ全体、チャットでは指したフィールドを渡す。
      if (h && !h.root) return { ...h, pointer: snap(elementsOf.get(h.file), h.pointer) || (keepField ? h.pointer : "") };
      const c = frame.getBoundingClientRect(), x = (e.clientX - c.left) / c.width, y = (e.clientY - c.top) / c.height;
      const area = (b: Box) => (b.x1 - b.x0) * (b.y1 - b.y0);
      let best: Box | undefined;
      for (const b of elementBoxes()) if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && (!best || area(b) < area(best))) best = b;
      return best ? { file: best.file, pointer: best.pointer, root: false } : h;
    },
    /** ページの中のファイル（要素の一覧を聞くもの） */
    files: (): string[] => [...new Set([rootFile, ...Array.from(svg.querySelectorAll("[data-kumu-file]"), (n) => n.getAttribute("data-kumu-file") ?? "")])].filter(Boolean),
  };
}

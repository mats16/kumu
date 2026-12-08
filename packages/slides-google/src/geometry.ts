// 要素の外接矩形と、ページをまたぐ採番でずれる要素の対応。compare と lint で同じ形を使う。

type Obj = Record<string, any>;
const EMU_PT = 12700;
export const pt = (d: Obj | undefined): number => (d?.magnitude ? (d.unit === "PT" ? d.magnitude : d.magnitude / EMU_PT) : 0);

export type M = [number, number, number, number, number, number];
const ID: M = [1, 0, 0, 1, 0, 0];
export function mat(t: Obj | undefined): M {
  if (!t) return ID;
  const k = t.unit === "PT" ? 1 : 1 / EMU_PT;
  return [t.scaleX ?? 0, t.shearY ?? 0, t.shearX ?? 0, t.scaleY ?? 0, (t.translateX ?? 0) * k, (t.translateY ?? 0) * k]; // 省いた値は 0（proto の既定）
}
export const mul = (p: M, c: M): M => [p[0] * c[0] + p[2] * c[1], p[1] * c[0] + p[3] * c[1], p[0] * c[2] + p[2] * c[3], p[1] * c[2] + p[3] * c[3], p[0] * c[4] + p[2] * c[5] + p[4], p[1] * c[4] + p[3] * c[5] + p[5]];
export const ap = (m: M, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

export type Box = { x: number; y: number; w: number; h: number; kind: string; e: Obj };

/** ページの要素の外接矩形（pt）。生成した ID はページの ID からの採番差を残す */
export function boxes(slide: Obj): Map<string, Box> {
  const sid: string = slide.objectId ?? "", pageId = /^(.*)_(\d+)(?:k[0-9a-z]*)?(?:h[0-9a-f]+)?$/.exec(sid), run = pageId?.[1];
  const out = new Map<string, Box>();
  const walk = (e: Obj, parent: M) => {
    const m = mul(parent, mat(e.transform ?? (e.elementGroup ? undefined : { scaleX: 1, scaleY: 1 })));
    if (e.elementGroup) return (e.elementGroup.children ?? []).forEach((c: Obj) => walk(c, m));
    let w = pt(e.size?.width), h = pt(e.size?.height);
    if (e.table) { // 表の大きさは列の幅と行の高さ（Google は字に合わせて伸ばした高さを返す）
      w = (e.table.tableColumns ?? []).reduce((s: number, c: Obj) => s + pt(c.columnWidth), 0);
      h = (e.table.tableRows ?? []).reduce((s: number, r: Obj) => s + pt(r.rowHeight ?? r.tableRowProperties?.minRowHeight), 0);
    }
    const xs: number[] = [], ys: number[] = [];
    for (const [x, y] of [[0, 0], [w, 0], [0, h], [w, h]] as const) {
      const [px, py] = ap(m, x, y);
      xs.push(px);
      ys.push(py);
    }
    const x = Math.min(...xs), y = Math.min(...ys);
    const kind = e.table ? "table" : e.line ? "line" : e.image ? "image" : e.shape?.placeholder ? `placeholder ${e.shape.placeholder.type}` : e.shape ? e.shape.shapeType : "element";
    out.set(e.objectId ?? "", { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y, kind, e });
  };
  for (const e of slide.pageElements ?? []) walk(e, [1, 0, 0, 1, 0, 0]);
  if (!run) return out;
  const sequence = (id: string) => {
    if (!id.startsWith(`${run}_`)) return null;
    const m = /^(\d+)(?:i[0-9a-f]+)?$/.exec(id.slice(run.length + 1));
    return m ? Number(m[1]) : null;
  };
  return new Map([...out].map(([id, box]) => {
    const n = sequence(id);
    return [id === `${sid}_n` ? "#slide_n" : n === null ? id : `#${n - Number(pageId![2])}`, box];
  }));
}

/** 対応のない生成 ID を、双方で一意に形が一致するときだけ結ぶ。local のキーを Google にそろえる */
export function matchBoxes(g: Map<string, Box>, l: Map<string, Box>, tx: number, ty: number): void {
  // フッターなど後から採番する要素は、一意に同じ形だと分かるものだけ対応づける
  const unmatched = (a: Map<string, Box>, b: Map<string, Box>) => [...a].filter(([id]) => /^#\d+$/.test(id) && !b.has(id));
  const gu = unmatched(g, l), lu = unmatched(l, g);
  const same = (a: Box, b: Box) => a.kind === b.kind && Math.abs(a.x - b.x) <= tx && Math.abs(a.y - b.y) <= ty && Math.abs(a.w - b.w) <= tx && Math.abs(a.h - b.h) <= ty;
  for (const [id, b] of gu) {
    const matches = lu.filter(([, a]) => same(a, b));
    if (matches.length !== 1 || gu.filter(([, c]) => same(c, matches[0]![1])).length !== 1) continue;
    const [localId, a] = matches[0]!;
    l.delete(localId);
    l.set(id, a);
  }
}

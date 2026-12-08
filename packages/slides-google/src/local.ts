// 組む要求を、Google を呼ばずに presentations.get の JSON の形にする。lint と描画が読む。
import { canonJson as canon } from "@kumu/core/json";
import { roundHalfEven } from "@kumu/core/py";
import type { Dict } from "@kumu/slides-core/theme";

type Ch = [string, Dict, Dict]; // [文字（UTF-16 の 1 単位に 1 つ。サロゲートの 2 つ目は ""）, 文字の書式, 段落の書式]


const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/** [slides-component-017] 組む要求 reqs（resolved）を presentations.get の形にする。p はデッキの masters・layouts。
 * 表の大きさは、Google と同じく 3,000,000 EMU の正方形にする。Google が描いてから決まるもの（画像の枠、ページ番号の枠、実際の折り返し）は入らない。
 * full なら、lint が見ない表の行の高さ（tableRowProperties）と罫線（horizontalBorderRows・verticalBorderRows）も presentations.get の形で入れる（描画のため。既定は入れない）。 */
export function localJson(reqs: Dict[], deck: { name: string; notes: Record<string, string>; imageRatios?: Record<number, number | null> }, p: Dict, opts: { full?: boolean } = {}): Dict {
  const master: Record<string, string | undefined> = {};
  for (const l of p.layouts ?? []) master[l.objectId] = l.layoutProperties?.masterObjectId;
  const slides: Dict[] = [];
  const els = new Map<string, [Dict, Dict[] | null]>(); // ID → (要素, 入っている並び)
  const texts = new Map<string, Ch[]>(); // "ID" か "ID|行|列" → 字の並び
  const cells = new Map<string, [string, number, number] | [string]>();

  const merge = (d: Dict, style: Dict, fields: string) => {
    for (const f of fields.split(",")) {
      delete d[f];
      if (f in style) d[f] = style[f];
    }
  };
  const span = (t: Ch[], rng: Dict): [number, number] => (rng.type === "ALL" ? [0, t.length] : [rng.startIndex ?? 0, rng.endIndex ?? t.length]);
  const paras = (t: Ch[], rng: Dict): Ch[] => { // 範囲にかかる段落の終わりの改行
    const [a, b] = span(t, rng);
    const ends = t.flatMap((c, j) => (c[0] === "\n" ? [j] : []));
    return ends.filter((j, i) => (i ? ends[i - 1]! + 1 : 0) < Math.max(b, a + 1) && j >= a).map((j) => t[j]!);
  };
  const emit = (t: Ch[]) => {
    const out: Dict[] = [];
    let start = 0;
    t.forEach(([c, , ps0], j) => {
      if (c !== "\n") return;
      const { _bullet, ...ps } = ps0;
      out.push({ paragraphMarker: { style: ps, ...(_bullet ? { bullet: {} } : {}) } });
      let run: Ch[] = [];
      const flush = () => run.length && out.push({ textRun: { content: run.map((x) => x[0]).join(""), style: clone(run[0]![1]) } });
      for (const x of t.slice(start, j + 1)) { // 同じ書式の字をまとめる
        if (run.length && canon(run[0]![1]) !== canon(x[1])) {
          flush();
          run = [];
        }
        run.push(x);
      }
      flush();
      start = j + 1;
    });
    return { textElements: out };
  };

  for (const r of reqs) {
    const [k, v] = Object.entries(r)[0] as [string, Dict];
    if (k === "replaceImage" && els.has(v.imageObjectId)) { // CENTER_CROP: 枠の大きさのまま、本物の画像で埋める（はみ出しを中央で切る）
      const e = els.get(v.imageObjectId)![0], img = /^@IMG(\d+)$/.exec(v.url);
      e.image = { contentUrl: v.url };
      const r = img ? deck.imageRatios?.[Number(img[1])] : null, fr = e.size.width.magnitude / e.size.height.magnitude;
      if (r) { // Google と同じ式で切り抜き（0 の辺は省く）
        const c = r > fr ? (1 - fr / r) / 2 : (1 - r / fr) / 2, crop: Dict = {};
        if (c > 0) Object.assign(crop, r > fr ? { leftOffset: c, rightOffset: c } : { topOffset: c, bottomOffset: c });
        if (Object.keys(crop).length) e.image.imageProperties = { cropProperties: crop };
      } else e.image.imageReplaceMethod = v.imageReplaceMethod; // shortcut: URL の画像は比が分からず cropProperties を書けない。URL の画像の大きさを読むようにしたら外す
      continue;
    }
    if (k === "updatePageElementsZOrder" && v.operation === "SEND_TO_BACK") { // 並びの順のまま、ページのいちばん下へ
      const ids: string[] = v.pageElementObjectIds, lst = els.get(ids[0]!)?.[1];
      if (!lst) continue;
      const move = ids.map((id) => els.get(id)![0]);
      lst.splice(0, lst.length, ...move, ...lst.filter((x) => !move.includes(x)));
      continue;
    }
    const o: string | undefined = v.objectId;
    const cl = v.cellLocation;
    const key = cl ? `${o}|${cl.rowIndex ?? 0}|${cl.columnIndex ?? 0}` : `${o}`;
    if (k === "createSlide") {
      const lid = v.slideLayoutReference.layoutId;
      slides.push({ objectId: o, pageElements: [], pageProperties: {}, slideProperties: { layoutObjectId: lid, masterObjectId: master[lid] ?? null } });
      els.set(o!, [slides[slides.length - 1]!, null]);
    } else if (["createShape", "createLine", "createImage", "createTable"].includes(k)) {
      const ep = v.elementProperties;
      let e: Dict = { objectId: o, size: ep.size, transform: ep.transform };
      if (k === "createShape" || k === "createLine") { // Google は図形と線を 3,000,000 EMU の正方形の縮尺で返し、縮尺を小数 4 けたに丸める
        const sq = { magnitude: 3000000, unit: "EMU" }, t: Dict = { ...ep.transform };
        for (const [a, d] of [["scaleX", "width"], ["scaleY", "height"]] as const) {
          t[a] = roundHalfEven((t[a] * ep.size[d].magnitude) / 3000000, 4);
          if (!t[a]) delete t[a]; // 0 の値は省く
        }
        e = { ...e, size: { width: sq, height: sq }, transform: t };
      }
      if (k === "createShape") e.shape = { shapeType: v.shapeType, shapeProperties: {} };
      else if (k === "createLine") e.line = { lineCategory: v.category, lineProperties: {} };
      else if (k === "createImage") e.image = { contentUrl: v.url };
      else
        e = {
          ...e, size: { width: { magnitude: 3000000, unit: "EMU" }, height: { magnitude: 3000000, unit: "EMU" } }, transform: { ...ep.transform, scaleX: 1, scaleY: 1 },
          table: { rows: v.rows, columns: v.columns, tableRows: Array.from({ length: v.rows }, (_, i) => ({ tableCells: Array.from({ length: v.columns }, (_, j) => ({ location: { rowIndex: i, columnIndex: j }, tableCellProperties: {} })) })) },
        };
      const lst = els.get(ep.pageObjectId)![0].pageElements as Dict[];
      lst.push(e);
      els.set(o!, [e, lst]);
    } else if (k === "groupObjects") {
      const kids = new Set(v.childrenObjectIds.map((c: string) => els.get(c)![0]));
      const lst = els.get(v.childrenObjectIds[0])![1]!;
      const at = lst.flatMap((x, i) => (kids.has(x) ? [i] : []));
      const g = { objectId: v.groupObjectId, transform: { scaleX: 1, scaleY: 1, unit: "EMU" }, elementGroup: { children: at.map((i) => lst[i]!) } };
      for (const i of [...at].reverse()) lst.splice(i, 1);
      lst.splice(at[0]!, 0, g);
      for (const c of g.elementGroup.children) els.set(c.objectId, [c, g.elementGroup.children]);
      els.set(g.objectId, [g, lst]);
    } else if (o === undefined || !els.has(o)) continue; // ページ番号の枠（_n）。Google がレイアウトから作るので、手元にはない
    else if (k === "deleteObject") {
      const [e, lst] = els.get(o)!;
      els.delete(o);
      const keep = lst!.filter((x) => x !== e);
      lst!.splice(0, lst!.length, ...keep);
    } else if (k === "insertText") {
      if (!texts.has(key)) {
        texts.set(key, [["\n", {}, {}]]);
        cells.set(key, cl ? [o, cl.rowIndex ?? 0, cl.columnIndex ?? 0] : [o]);
      }
      const add: Ch[] = [];
      for (const c of v.text as string) {
        add.push([c, {}, {}]);
        if (c.length > 1) add.push(["", {}, {}]);
      }
      texts.get(key)!.splice(v.insertionIndex, 0, ...add);
    } else if (k === "updateTextStyle" && texts.has(key)) {
      const t = texts.get(key)!, [a, b] = span(t, v.textRange);
      for (const c of t.slice(a, b)) {
        c[1] = { ...c[1] };
        merge(c[1], v.style, v.fields);
      }
    } else if (k === "updateParagraphStyle" && texts.has(key)) for (const c of paras(texts.get(key)!, v.textRange)) merge(c[2], v.style, v.fields);
    else if (k === "createParagraphBullets" && texts.has(key)) for (const c of paras(texts.get(key)!, v.textRange)) c[2]._bullet = true;
    else if (k === "updatePageElementTransform") {
      const e = els.get(o)![0], a = v.transform, b = e.transform ?? { scaleX: 1, scaleY: 1 };
      if (v.applyMode === "ABSOLUTE") e.transform = clone(a);
      else {
        const ax = (a.translateX ?? 0) / (a.unit === "PT" ? 1 : 12700), ay = (a.translateY ?? 0) / (a.unit === "PT" ? 1 : 12700);
        const bx = (b.translateX ?? 0) / (b.unit === "PT" ? 1 : 12700), by = (b.translateY ?? 0) / (b.unit === "PT" ? 1 : 12700);
        const aa = a.scaleX ?? 0, ab = a.shearY ?? 0, ac = a.shearX ?? 0, ad = a.scaleY ?? 0;
        const ba = b.scaleX ?? 0, bb = b.shearY ?? 0, bc = b.shearX ?? 0, bd = b.scaleY ?? 0;
        e.transform = { scaleX: aa * ba + ac * bb, shearY: ab * ba + ad * bb, shearX: aa * bc + ac * bd, scaleY: ab * bc + ad * bd,
          translateX: aa * bx + ac * by + ax, translateY: ab * bx + ad * by + ay, unit: "PT" };
      }
    }
    else if (k === "updateImageProperties") merge(els.get(o)![0].image.imageProperties ??= {}, v.imageProperties, v.fields);
    else if (k === "updateShapeProperties") merge(els.get(o)![0].shape.shapeProperties, v.shapeProperties, v.fields);
    else if (k === "updateLineProperties") merge(els.get(o)![0].line.lineProperties, v.lineProperties, v.fields);
    else if (k === "updatePageProperties") merge(els.get(o)![0].pageProperties, v.pageProperties, v.fields);
    else if (k === "updatePageElementAltText") Object.assign(els.get(o)![0], { title: v.title, description: v.description });
    else if (k === "updateTableCellProperties") {
      const rng = v.tableRange, rows = els.get(o)![0].table.tableRows as Dict[];
      const r0 = rng.location.rowIndex ?? 0, c0 = rng.location.columnIndex ?? 0;
      for (const row of rows.slice(r0, r0 + rng.rowSpan)) for (const cell of row.tableCells.slice(c0, c0 + rng.columnSpan)) merge(cell.tableCellProperties, v.tableCellProperties, v.fields);
    } else if (k === "updateTableColumnProperties") { // 列の幅（lint が表のセルの折り返しを見積もる）
      const tb = els.get(o)![0].table;
      tb.tableColumns ??= Array.from({ length: tb.columns }, () => ({}));
      for (const j of v.columnIndices) merge(tb.tableColumns[j], v.tableColumnProperties, v.fields);
    } else if (opts.full && k === "updateTableRowProperties") {
      const rows = els.get(o)![0].table.tableRows as Dict[];
      for (const i of v.rowIndices) merge((rows[i]!.tableRowProperties ??= {}), v.tableRowProperties, v.fields);
    } else if (opts.full && k === "updateTableBorderProperties") {
      const tb = els.get(o)![0].table, rng = v.tableRange, pos: string = v.borderPosition ?? "ALL";
      const r0 = rng.location.rowIndex ?? 0, c0 = rng.location.columnIndex ?? 0, r1 = r0 + rng.rowSpan, c1 = c0 + rng.columnSpan;
      tb.horizontalBorderRows ??= Array.from({ length: tb.rows + 1 }, (_, h) => ({ tableBorderCells: Array.from({ length: tb.columns }, (_, c) => ({ location: { rowIndex: h, columnIndex: c }, tableBorderProperties: {} })) }));
      tb.verticalBorderRows ??= Array.from({ length: tb.rows }, (_, r) => ({ tableBorderCells: Array.from({ length: tb.columns + 1 }, (_, c) => ({ location: { rowIndex: r, columnIndex: c }, tableBorderProperties: {} })) }));
      const outer = ["ALL", "OUTER"].includes(pos), inner = ["ALL", "INNER"].includes(pos);
      const hOk = (h: number) => (h === r0 && (outer || pos === "TOP")) || (h === r1 && (outer || pos === "BOTTOM")) || (h > r0 && h < r1 && (inner || pos === "INNER_HORIZONTAL"));
      const vOk = (c: number) => (c === c0 && (outer || pos === "LEFT")) || (c === c1 && (outer || pos === "RIGHT")) || (c > c0 && c < c1 && (inner || pos === "INNER_VERTICAL"));
      for (let h = r0; h <= r1; h++) if (hOk(h)) for (let c = c0; c < c1; c++) merge(tb.horizontalBorderRows[h].tableBorderCells[c].tableBorderProperties, v.tableBorderProperties, v.fields);
      for (let r = r0; r < r1; r++) for (let c = c0; c <= c1; c++) if (vOk(c)) merge(tb.verticalBorderRows[r].tableBorderCells[c].tableBorderProperties, v.tableBorderProperties, v.fields);
    } else if (k === "mergeTableCells") { // 結合したセルは、左上のセルが rowSpan・columnSpan を持つ
      const rng = v.tableRange;
      Object.assign(els.get(o)![0].table.tableRows[rng.location.rowIndex].tableCells[rng.location.columnIndex], { rowSpan: rng.rowSpan, columnSpan: rng.columnSpan });
    }
  }
  for (const [key, t] of texts) {
    const [o, ...cell] = cells.get(key)!;
    const e = els.get(o)![0];
    (cell.length ? e.table.tableRows[cell[0]!].tableCells[cell[1]!] : e.shape).text = emit(t);
  }
  for (const s of slides) {
    const note = deck.notes[s.objectId];
    if (note)
      s.slideProperties.notesPage = {
        notesProperties: { speakerNotesObjectId: s.objectId + ":notes" },
        pageElements: [{ objectId: s.objectId + ":notes", shape: { text: emit([...[...note].map((c): Ch => [c, {}, {}]), ["\n", {}, {}]]) } }],
      };
  }
  return { title: p.title ?? deck.name, slides, masters: p.masters ?? [], layouts: p.layouts ?? [] };
}

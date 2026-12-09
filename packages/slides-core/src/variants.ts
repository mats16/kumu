// 宣言的スライド JSON（slides/v1）の要素から、意味を保ったまま表現・配置を変える決定論的バリアント候補を生成する。
// ブラウザー安全（node: を使わない）。最終的なスキーマ・レイアウト適合は呼び出し側のコンパイルで検証する。
import { deepEqual } from "@kumu/core/fs";
import { inlineTokens, type InlineToken } from "@kumu/core/inline";
import { listMarks } from "./spec/elements/list.ts";

export type ElementVariant = {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly value: Record<string, unknown>;
};

type Dict = Record<string, unknown>;

const isDict = (v: unknown): v is Dict => v !== null && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
function plain(s: string): string {
  const text = (tokens: InlineToken[]): string => tokens.map((t): string => {
    if (t.kind === "break") return " ";
    if (t.kind === "link") return `[${text(t.children)}](${t.url})`;
    return "children" in t ? text(t.children) : t.text;
  }).join("");
  return text(inlineTokens(s, "slides")).replace(/\s+/g, " ").trim();
}
const plainNoBullet = (s: string): string => s.split(/\r?\n/).map((l) => l.replace(/^\s*[-*•・]\s+/, "").trim()).filter(Boolean).join(" / ");
const hasBullets = (s: string): boolean => s.split(/\r?\n/).some((l) => /^\s*-\s+/.test(l));

/** 置換後のトップ要素へ元の幾何・識別キー（id, w, h, x, y）を引き継ぐ。 */
function carryMeta(orig: Dict, next: Dict, dropHeight = false): Dict {
  const out: Dict = { ...next };
  for (const k of ["id", "w", "x", "y"] as const) if (orig[k] !== undefined && out[k] === undefined) out[k] = orig[k];
  if (!dropHeight && orig.h !== undefined && out.h === undefined) out.h = orig.h;
  return out;
}

/** 文字列から stat 用の「数値＋単位」を抽出する（全カードで一貫して抜けるときのみ採用）。 */
function extractMetric(card: Dict): { value: string; unit?: string; caption: string; subtitle?: string } | null {
  const title = str(card.title), text = str(card.text);
  const tryMatch = (src: string): { value: string; unit?: string; rest: string } | null => {
    const p = plain(src);
    const m = /^([+-]?(?:¥|\$|€)?\d[\d,]*(?:\.\d+)?)\s*(%|％|倍|x|X|件|人|社|ms|s|秒|分|時間|日|週間|ヶ月|か月|年|GB|TB|MB|KB|円|万円|億円|pt|px|in)?(?:\s+(.*))?$/.exec(p);
    if (!m) return null;
    const value = m[1]!, unit = m[2] || undefined, rest = (m[3] ?? "").trim();
    return { value, ...(unit ? { unit } : {}), rest };
  };
  const fromTitle = title ? tryMatch(title) : null;
  if (fromTitle && !fromTitle.rest) {
    const body = plain(text);
    if (!body) return null;
    const lines = text.split(/\r?\n/).map((l) => plain(l.replace(/^\s*-\s+/, ""))).filter(Boolean);
    return { value: fromTitle.value, ...(fromTitle.unit ? { unit: fromTitle.unit } : {}), caption: lines[0] ?? body, ...(lines[1] ? { subtitle: lines.slice(1).join(" / ") } : {}) };
  }
  const fromText = !fromTitle && text && !hasBullets(text) ? tryMatch(text.split(/\r?\n/)[0]!) : null;
  if (fromText && title) {
    const restLines = [fromText.rest, ...text.split(/\r?\n/).slice(1).map((l) => plain(l))].filter(Boolean);
    return { value: fromText.value, ...(fromText.unit ? { unit: fromText.unit } : {}), caption: plain(title), ...(restLines.length ? { subtitle: restLines.join(" / ") } : {}) };
  }
  return null;
}

/** カード 1 枚の本文テキストを単一セル向けに整形する。 */
function cardSummary(card: Dict): string {
  if (typeof card.text === "string" && card.text.trim()) return card.text.trim();
  if (Array.isArray(card.items)) {
    return card.items
      .filter((it): it is Dict => isDict(it))
      .map((it) => [str(it.title), str(it.text)].filter(Boolean).join(": "))
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

/** row / grid のカード群（2〜6 枚）向けバリアント。 */
function cardGroupVariants(orig: Dict, cards: Dict[]): ElementVariant[] {
  const out: ElementVariant[] = [];
  const convertible = !orig.arrows && cards.every((c) => !c.icon && c.num === undefined && !c.image && !c.badge && !c.id
    && !(str(c.text) && Array.isArray(c.items)));
  const allHaveTitle = cards.every((c) => str(c.title).length > 0);
  const allHaveBody = cards.every((c) => cardSummary(c).length > 0);

  // 1. table 化（items の見出しが全カードで一致するなら比較マトリクス、そうでなければ 2 列表）
  if (convertible && allHaveTitle && allHaveBody) {
    const itemLists = cards.map((c) => (Array.isArray(c.items) ? c.items.filter(isDict) : null));
    const keys = itemLists[0]?.map((it) => str(it.title)) ?? [];
    const matrix = keys.length >= 2 && itemLists.every((ls) => ls && ls.length === keys.length && ls.every((it, i) => str(it.title) === keys[i]));
    if (matrix) {
      const rows = [
        ["項目", ...cards.map((c) => plain(str(c.title)))],
        ...keys.map((k, ri) => [k, ...itemLists.map((ls) => str(ls![ri]!.text))]),
      ];
      out.push({ id: "table", label: "比較表にする", description: `${cards.length} 枚のカードを項目別の table へ変換`, value: carryMeta(orig, { type: "table", rows }, true) });
    } else {
      const rows = [["項目", "内容"], ...cards.map((c) => [plain(str(c.title)), cardSummary(c)])];
      out.push({ id: "table", label: "表にまとめる", description: `${cards.length} 枚のカードを 2 列の table へ変換`, value: carryMeta(orig, { type: "table", rows, columnRatios: [1, 2.5] }, true) });
    }
  }

  // 2. stat 並び化（全カードから数値＋単位が抽出できる場合）
  const metrics = cards.map(extractMetric);
  if (convertible && metrics.every((m) => m !== null)) {
    const items = metrics.map((m) => ({ type: "stat", value: m!.value, ...(m!.unit ? { unit: m!.unit } : {}), caption: m!.caption, ...(m!.subtitle ? { subtitle: m!.subtitle } : {}), align: "center" }));
    const container = cards.length >= 4 ? { type: "grid", columns: cards.length === 4 ? 2 : 3, items } : { type: "row", items };
    out.push({ id: "stat-group", label: "指標カード (stat) にする", description: "数値を大きく強調した stat 並びへ変換", value: carryMeta(orig, container, true) });
  }

  // 3. list 化（箇条書きを含むカードはインライン区切りに整える）
  if (convertible && (allHaveTitle || allHaveBody)) {
    const listItems = cards.map((c) => {
      const title = plain(str(c.title));
      const rawBody = cardSummary(c);
      const text = rawBody ? (hasBullets(rawBody) ? plainNoBullet(rawBody) : rawBody) : "";
      const item: Dict = {};
      if (title) item.title = title;
      if (text) item.text = text;
      if (typeof c.icon === "string") item.icon = c.icon;
      else if (typeof c.num === "string" || typeof c.num === "number") item.num = c.num;
      return item;
    }).filter((it) => it.title || it.text);
    if (listItems.length === cards.length) {
      out.push({ id: "list", label: "番号付きリストにする", description: "縦方向の list に整理して一覧性を上げる", value: carryMeta(orig, { type: "list", items: listItems }, true) });
    }
  }

  // 4. 配置・スタイル切替（row ↔ grid / stack、PANEL 面、accentBar）
  if (orig.type === "row" && cards.length >= 4 && !orig.arrows) {
    out.push({ id: "grid-2col", label: "2 列グリッドにする", description: "横の窮屈さを避けて 2 列の grid へ折り返す", value: carryMeta(orig, { type: "grid", columns: 2, items: cards }, true) });
  } else if (orig.type === "grid" && cards.length <= 4) {
    out.push({ id: "row", label: "横 1 列 (row) に並べる", description: "1 行に並べて横比較しやすくする", value: carryMeta(orig, { type: "row", items: cards }, true) });
  } else if (orig.type === "row" && cards.length <= 3) {
    out.push({
      id: "panel-cards",
      label: "淡い面 (PANEL) に統一",
      description: "枠線を外した PANEL 地で落ち着いた面構成にする",
      value: carryMeta(orig, { ...orig, items: cards.map(({ borderColor: _, accentBar: __, ...rest }) => ({ ...rest, backgroundColor: "PANEL" })) }),
    });
    out.push({
      id: "accent-bar-cards",
      label: "左アクセント帯を付ける",
      description: "各カードの左端に ACCENT 帯を付けて視線を揃える",
      value: carryMeta(orig, { ...orig, items: cards.map(({ shape: _, ...rest }) => ({ ...rest, shape: "rectangle", accentBar: { side: "left", color: "ACCENT" } })) }),
    });
  }
  return out;
}

/** row / grid の stat 群（2〜6 個）向けバリアント。 */
function statGroupVariants(orig: Dict, stats: Dict[]): ElementVariant[] {
  const out: ElementVariant[] = [];
  const cards = stats.map((s) => {
    const title = [String(s.value ?? ""), str(s.unit)].filter(Boolean).join(" ");
    const text = [str(s.caption), str(s.subtitle)].filter(Boolean).join("\n");
    return { type: "card", title, ...(text ? { text } : {}), shape: "rectangle", accentBar: { side: "top", color: "ACCENT" } };
  });
  if (!stats.some((s) => s.id)) out.push({ id: "card-group", label: "アクセント帯付きカードにする", description: "数値をタイトルにした card 並びへ変換", value: carryMeta(orig, { ...orig, items: cards }, true) });

  const hasSub = stats.some((s) => str(s.subtitle).length > 0);
  const rows = [
    hasSub ? ["指標", "値", "補足"] : ["指標", "値"],
    ...stats.map((s) => {
      const val = [String(s.value ?? ""), str(s.unit)].filter(Boolean).join(" ");
      return hasSub ? [str(s.caption) || "-", val, str(s.subtitle) || "-"] : [str(s.caption) || "-", val];
    }),
  ];
  if (!orig.arrows && !stats.some((s) => s.id)) out.push({ id: "table", label: "指標テーブルにする", description: "数値と補足を table にまとめる", value: carryMeta(orig, { type: "table", rows }, true) });

  const allDark = stats.every((s) => s.backgroundColor === "INVERSE");
  out.push({
    id: allDark ? "panel-stats" : "inverse-stats",
    label: allDark ? "淡い面 (PANEL) に抑える" : "濃い地 (INVERSE) で強調",
    description: allDark ? "背景を PANEL に落として落ち着いた印象にする" : "背景を INVERSE にして指標全体を強く見せる",
    value: carryMeta(orig, { ...orig, items: stats.map(({ borderColor: _, color: __, ...s }) => ({ ...s, backgroundColor: allDark ? "PANEL" : "INVERSE" })) }),
  });

  const allCenter = stats.every((s) => s.align === "center");
  out.push({
    id: allCenter ? "align-left" : "align-center",
    label: allCenter ? "左揃えにする" : "中央揃えにする",
    description: allCenter ? "数字と説明を左端に揃える" : "数字と説明を中央に揃える",
    value: carryMeta(orig, { ...orig, items: stats.map((s) => ({ ...s, align: allCenter ? "left" : "center" })) }),
  });
  return out;
}

/** 汎用コンテナ（row / grid / stack）向けバリアント。 */
function containerVariants(orig: Dict): ElementVariant[] {
  const items = Array.isArray(orig.items) ? orig.items : [];
  if (items.length < 2 || items.length > 6 || !items.every(isDict)) return [];
  if (items.some((it) => it.type === "arrow")) return [];
  if ((orig.type === "row" || orig.type === "grid") && items.every((it) => it.type === "card")) return cardGroupVariants(orig, items);
  if ((orig.type === "row" || orig.type === "grid") && items.every((it) => it.type === "stat")) return statGroupVariants(orig, items);

  const out: ElementVariant[] = [];
  if (orig.type === "row") {
    if (items.length >= 4 && !orig.arrows) out.push({ id: "grid-2col", label: "2 列グリッドにする", description: "横並びを 2 列の grid に折り返す", value: carryMeta(orig, { type: "grid", columns: 2, items }, true) });
    if (items.length <= 4) {
      const arrows = !orig.arrows;
      out.push({ id: arrows ? "row-arrows" : "row-plain", label: arrows ? "矢印でつなぐ" : "矢印を外す", description: arrows ? "要素間を流れの矢印で結ぶ" : "要素間の矢印を外す", value: carryMeta(orig, arrows ? { ...orig, arrows: true } : (({ arrows: _, ...r }) => r)(orig)) });
    }
    if (items.length === 2 && !orig.itemRatios) {
      out.push({ id: "ratio-2-1", label: "左を広く (2:1)", description: "左カラムを主役にした 2:1 比率", value: carryMeta(orig, { ...orig, itemRatios: [2, 1] }) });
      out.push({ id: "ratio-1-2", label: "右を広く (1:2)", description: "右カラムを主役にした 1:2 比率", value: carryMeta(orig, { ...orig, itemRatios: [1, 2] }) });
    }
    if (!orig.arrows) out.push({ id: "stack", label: "縦積み (stack) にする", description: "横並びを縦方向に積む", value: carryMeta(orig, { type: "stack", items }, true) });
  } else if (orig.type === "grid") {
    if (items.length <= 4) out.push({ id: "row", label: "横 1 列 (row) に並べる", description: "1 行に並べて横比較する", value: carryMeta(orig, { type: "row", items }, true) });
    const cols = Number(orig.columns) || 2;
    const altCols = cols === 2 && items.length >= 3 ? 3 : 2;
    if (altCols !== cols) out.push({ id: `grid-${altCols}col`, label: `${altCols} 列グリッドにする`, description: `列数を ${cols} 列から ${altCols} 列へ変える`, value: carryMeta(orig, { ...orig, columns: altCols }, true) });
    out.push({ id: "stack", label: "縦積み (stack) にする", description: "縦 1 列に並べる", value: carryMeta(orig, { type: "stack", items }, true) });
  } else if (orig.type === "stack") {
    if (items.length <= 4) out.push({ id: "row", label: "横並び (row) にする", description: "縦積みを横 1 列へ展開する", value: carryMeta(orig, { type: "row", items }, true) });
    if (items.length >= 4) out.push({ id: "grid-2col", label: "2 列グリッドにする", description: "2 列の grid へ整理する", value: carryMeta(orig, { type: "grid", columns: 2, items }, true) });
  }
  return out;
}

/** table 向けバリアント（結合セルのない表）。 */
function tableVariants(orig: Dict): ElementVariant[] {
  const rows = Array.isArray(orig.rows) ? orig.rows : [];
  if (rows.length < 2 || !rows.every(Array.isArray)) return [];
  const hasSpan = rows.some((r) => (r as unknown[]).some((c) => isDict(c) && (Number(c.colspan ?? 1) > 1 || Number(c.rowspan ?? 1) > 1)));
  if (hasSpan) return [];

  const cellText = (c: unknown): string => (typeof c === "string" ? c.trim() : isDict(c) ? str(c.text) : "");
  const headerCount = orig.headerRows === undefined ? 1 : Number(orig.headerRows);
  const headers = headerCount >= 1 ? (rows[0] as unknown[]).map((c) => plain(cellText(c))) : [];
  const dataRows = rows.slice(headerCount) as unknown[][];
  const out: ElementVariant[] = [];

  // 1. カード並び化（データ行 2〜6 行）
  if (headerCount <= 1 && dataRows.length >= 2 && dataRows.length <= 6) {
    const cards = dataRows.map((r) => {
      const cells = r.map(cellText);
      const title = [headers[0], plain(cells[0] ?? "")].filter(Boolean).join(": ");
      const text = cells.slice(1).map((v, i) => headers[i + 1] ? `${headers[i + 1]}: ${v}` : v).filter(Boolean).join("\n");
      return { type: "card", ...(title ? { title } : {}), ...(text ? { text } : {}) };
    });
    const container = cards.length >= 4 ? { type: "grid", columns: 2, items: cards } : { type: "row", items: cards };
    out.push({ id: "cards", label: cards.length >= 4 ? "2 列カードにする" : "カード横並びにする", description: `${dataRows.length} 行の表を card 群へ展開`, value: carryMeta(orig, container, true) });
  }

  // 2. list 化（2 列、または 3 列以内で各行に見出しがあるとき）
  if (headerCount <= 1 && dataRows.length >= 2 && dataRows.length <= 6 && (dataRows[0]?.length ?? 0) >= 2 && (dataRows[0]?.length ?? 0) <= 3) {
    const items = dataRows.map((r) => {
      const cells = r.map(cellText);
      const title = [headers[0], plain(cells[0] ?? "")].filter(Boolean).join(": ");
      const bodyParts = cells.slice(1).map((v, i) => {
        const clean = hasBullets(v) ? plainNoBullet(v) : v;
        return headers[i + 1] ? `${headers[i + 1]}: ${clean}` : clean;
      }).filter(Boolean);
      return { ...(title ? { title } : {}), ...(bodyParts.length ? { text: bodyParts.join(" / ") } : {}) };
    }).filter((it) => it.title || it.text);
    if (items.length === dataRows.length) {
      out.push({ id: "list", label: "番号付きリストにする", description: "表の各行を list 項目へ変換", value: carryMeta(orig, { type: "list", items }, true) });
    }
  }

  // 3. 罫線・縞模様切替
  const borders = str(orig.borders) || "rows";
  out.push({
    id: borders === "grid" ? "borders-rows" : "borders-grid",
    label: borders === "grid" ? "横罫線のみにする" : "格子罫線 (grid) にする",
    description: borders === "grid" ? "縦線を外してすっきり見せる" : "セル境界を明確にする",
    value: carryMeta(orig, { ...orig, borders: borders === "grid" ? "rows" : "grid" }),
  });
  return out;
}

/** list 向けバリアント（2〜6 項目）。 */
function listVariants(orig: Dict): ElementVariant[] {
  const raw = Array.isArray(orig.items) ? orig.items : [];
  if (raw.length < 2 || raw.length > 6) return [];
  const marks = listMarks(orig as unknown as Parameters<typeof listMarks>[0]);
  const items = raw.map((it, i) => {
    const d: Dict = typeof it === "string" ? { text: it } : isDict(it) ? it : {};
    return {
      title: str(d.title),
      text: str(d.text),
      mark: marks[i]!,
    };
  });
  const out: ElementVariant[] = [];

  // 1. card 並び化
  const cards = items.map((it) => ({
    type: "card",
    [it.mark[0]]: it.mark[1],
    ...(it.title ? { title: it.title } : {}),
    ...(it.text ? { text: it.text } : {}),
  }));
  const container = cards.length >= 4 ? { type: "grid", columns: 2, items: cards } : { type: "row", items: cards };
  out.push({ id: "cards", label: cards.length >= 4 ? "2 列カードにする" : "カード横並びにする", description: `${items.length} 項目を印付き card 並びへ展開`, value: carryMeta(orig, container, true) });

  // 2. flow 化（2〜5 項目で各ラベルが短いとき）
  const plainMarkers = !orig.icon && orig.start === undefined && orig.digits === undefined
    && raw.every((it) => typeof it === "string" || (isDict(it) && !it.icon && it.num === undefined && !it.image));
  if (plainMarkers && items.length >= 2 && items.length <= 5) {
    const labels = items.map((it) => [it.title, it.text].filter(Boolean).join(": "));
    if (labels.every((l) => l.length > 0 && l.length <= 16)) {
      const nodes = labels.map((label, i) => ({ id: `step${i + 1}`, text: label }));
      const edges = nodes.slice(0, -1).map((n, i) => ({ from: n.id, to: nodes[i + 1]!.id }));
      out.push({ id: "flow", label: "フロー図 (flow) にする", description: "項目を左から右のステップ図へ変換", value: carryMeta(orig, { type: "flow", nodes, edges }, true) });
    }
  }

  // 3. table 化（title と text の両方を全項目が持つとき）
  if (plainMarkers && items.every((it) => it.title && it.text)) {
    const rows = [["項目", "内容"], ...items.map((it) => [it.title, it.text])];
    out.push({ id: "table", label: "表にまとめる", description: "見出しと説明を 2 列の table へ変換", value: carryMeta(orig, { type: "table", rows, columnRatios: [1, 2.5] }, true) });
  }

  // 4. 印の形切替
  const shape = str(orig.shape) || "ellipse";
  out.push({
    id: shape === "round-rectangle" ? "mark-ellipse" : "mark-round-rect",
    label: shape === "round-rectangle" ? "番号を丸型にする" : "番号を角丸四角にする",
    description: "番号バッジの輪郭を切り替える",
    value: carryMeta(orig, { ...orig, shape: shape === "round-rectangle" ? "ellipse" : "round-rectangle" }),
  });
  return out;
}

/** 単一 card 向けバリアント。 */
function singleCardVariants(orig: Dict): ElementVariant[] {
  const out: ElementVariant[] = [];
  const bg = str(orig.backgroundColor) || "CARD";
  const hasPitch = orig.itemPitch !== undefined;

  if (bg !== "PANEL") {
    const { borderColor: _, accentBar: __, ...rest } = orig;
    out.push({ id: "panel", label: "淡い面 (PANEL) にする", description: "枠線なしの落ち着いた PANEL 地にする", value: carryMeta(orig, { ...rest, backgroundColor: "PANEL" }) });
  }
  if (!orig.accentBar) {
    const { shape: _, ...rest } = orig;
    out.push({ id: "accent-bar", label: "左アクセント帯を付ける", description: "四角カード＋左 ACCENT 帯で視線を集める", value: carryMeta(orig, { ...rest, shape: "rectangle", accentBar: { side: "left", color: "ACCENT" } }) });
  }
  if (bg !== "INVERSE" && !hasPitch) {
    const { borderColor: _, accentBar: __, ...rest } = orig;
    out.push({ id: "inverse", label: "濃い地 (INVERSE) で強調", description: "反転色でカードの優先度を上げる", value: carryMeta(orig, { ...rest, backgroundColor: "INVERSE" }) });
  }
  if (!orig.title && !orig.text && !orig.icon && orig.num === undefined && !orig.image && !orig.badge
    && Array.isArray(orig.items) && orig.items.length >= 2 && orig.items.every(isDict)) {
    const items = orig.items.map((it) => ({ title: str(it.title), text: hasBullets(str(it.text)) ? plainNoBullet(str(it.text)) : str(it.text) }));
    out.push({ id: "list", label: "番号付きリストにする", description: "カード内 items を独立した list へ展開", value: carryMeta(orig, { type: "list", items }, true) });
  }
  return out;
}

/** 単一 stat 向けバリアント。 */
function singleStatVariants(orig: Dict): ElementVariant[] {
  const out: ElementVariant[] = [];
  const bg = str(orig.backgroundColor) || "CARD";
  if (bg !== "INVERSE") {
    const { borderColor: _, color: __, ...rest } = orig;
    out.push({ id: "inverse", label: "濃い地 (INVERSE) で強調", description: "反転背景で数値を主役にする", value: carryMeta(orig, { ...rest, backgroundColor: "INVERSE" }) });
  }
  if (bg !== "PANEL") {
    const { borderColor: _, color: __, ...rest } = orig;
    out.push({ id: "panel", label: "淡い面 (PANEL) にする", description: "枠線なしの PANEL 背景にする", value: carryMeta(orig, { ...rest, backgroundColor: "PANEL" }) });
  }
  const nextAlign = orig.align === "center" ? "left" : "center";
  out.push({ id: `align-${nextAlign}`, label: nextAlign === "center" ? "中央揃えにする" : "左揃えにする", description: "数値と注釈の揃えを切り替える", value: carryMeta(orig, { ...orig, align: nextAlign }) });

  const title = [String(orig.value ?? ""), str(orig.unit)].filter(Boolean).join(" ");
  const text = [str(orig.caption), str(orig.subtitle)].filter(Boolean).join("\n");
  out.push({ id: "card", label: "アクセント帯付きカードにする", description: "左帯付きの card 表現へ変換", value: carryMeta(orig, { type: "card", title, ...(text ? { text } : {}), shape: "rectangle", accentBar: { side: "left", color: "ACCENT" } }, true) });
  return out;
}

/** flow 向けバリアント。 */
function flowVariants(orig: Dict): ElementVariant[] {
  const nodes = Array.isArray(orig.nodes) ? orig.nodes.filter(isDict) : [];
  if (nodes.length < 2 || nodes.length > 5) return [];
  const edges = Array.isArray(orig.edges) ? orig.edges : [];
  // 手順へ写せるのは、配列順の一本鎖で、辺に条件や番号がない図だけ。
  if (edges.length !== nodes.length - 1 || nodes.slice(0, -1).some((n, i) =>
    !edges.some((e) => isDict(e) && e.from === n.id && e.to === nodes[i + 1]!.id && !e.label && e.num === undefined && e.arrowhead !== false))) return [];
  const out: ElementVariant[] = [];
  out.push({
    id: "list",
    label: "番号付きリストにする",
    description: "フローのノードを手順リストへ変換",
    value: carryMeta(orig, { type: "list", items: nodes.map((n) => ({ text: str(n.text) })) }, true),
  });
  if (nodes.length <= 4) {
    out.push({
      id: "row-cards",
      label: "矢印付きカード横並びにする",
      description: "各ステップを num 付き card の横並びに変換",
      value: carryMeta(orig, { type: "row", arrows: true, items: nodes.map((n, i) => ({ type: "card", id: n.id, num: i + 1, text: str(n.text) })) }, true),
    });
  }
  return out;
}

/** text 向けバリアント。 */
function textVariants(orig: Dict): ElementVariant[] {
  const text = str(orig.text);
  if (!text) return [];
  const out: ElementVariant[] = [];
  out.push({ id: "panel-card", label: "PANEL カードで囲む", description: "淡い面カードに入れてまとまりを出す", value: carryMeta(orig, { type: "card", text, backgroundColor: "PANEL" }, true) });
  out.push({ id: "accent-callout", label: "左帯コールアウトにする", description: "左アクセント帯付きの強調カードにする", value: carryMeta(orig, { type: "card", text, shape: "rectangle", accentBar: { side: "left", color: "ACCENT" } }, true) });
  if (hasBullets(text)) {
    const lines = text.split(/\r?\n/).map((l) => l.replace(/^\s*-\s+/, "").trim()).filter(Boolean);
    if (lines.length >= 2 && lines.length <= 6) {
      out.push({ id: "list", label: "番号付きリストにする", description: "箇条書きを番号付きの list に変換", value: carryMeta(orig, { type: "list", items: lines.map((l) => ({ text: l })) }, true) });
    }
  }
  out.push({ id: "inverse-card", label: "濃い強調カードにする", description: "INVERSE 地で強い結論ブロックにする", value: carryMeta(orig, { type: "card", text, backgroundColor: "INVERSE" }, true) });
  return out;
}

/** bars 向けバリアント。 */
function barsVariants(orig: Dict): ElementVariant[] {
  const items = Array.isArray(orig.items) ? orig.items.filter(isDict) : [];
  if (!items.length) return [];
  const out: ElementVariant[] = [];
  const multi = Array.isArray(orig.series) && orig.series.length > 0;
  if (!multi && !orig.lineChart) {
    const nextH = !orig.horizontal;
    out.push({ id: nextH ? "horizontal" : "vertical", label: nextH ? "横棒グラフにする" : "縦棒グラフにする", description: nextH ? "項目名を読みやすい横棒へ切替" : "推移を見やすい縦棒へ切替", value: carryMeta(orig, { ...orig, horizontal: nextH }) });
  }
  const nextTicks = !orig.ticks;
  out.push({ id: nextTicks ? "with-ticks" : "no-ticks", label: nextTicks ? "目盛りを付ける" : "目盛りを外す", description: nextTicks ? "軸と目盛りを表示して定量比較しやすくする" : "目盛りを外して棒の数字に集中させる", value: carryMeta(orig, { ...orig, ticks: nextTicks }) });
  if (!multi && !orig.lineChart && !orig.threshold && orig.max === undefined && !items.some((it) => it.tentative)) {
    const unit = str(orig.unit);
    const rows = [[str(orig.caption) || "項目", unit ? `値 (${unit})` : "値"], ...items.map((it) => [str(it.name), `${it.value ?? ""}${unit ? ` ${unit}` : ""}`])];
    out.push({ id: "table", label: "数値テーブルにする", description: "グラフの元データを table にまとめる", value: carryMeta(orig, { type: "table", rows }, true) });
  }
  return out;
}

/** image 向けバリアント。 */
function imageVariants(orig: Dict): ElementVariant[] {
  const out: ElementVariant[] = [];
  const nextFit = orig.fit === "cover" ? "contain" : "cover";
  out.push({ id: `fit-${nextFit}`, label: nextFit === "cover" ? "枠いっぱいに切り抜く (cover)" : "全体を見せる (contain)", description: "画像の収め方を切り替える", value: carryMeta(orig, { ...orig, fit: nextFit }) });
  if (orig.borderColor) {
    const { borderColor: _, ...rest } = orig;
    out.push({ id: "no-border", label: "枠線を外す", description: "画像の枠線を外す", value: carryMeta(orig, rest) });
  } else {
    out.push({ id: "border-rule", label: "枠線 (RULE) を付ける", description: "背景と同化しないよう淡い枠線を付ける", value: carryMeta(orig, { ...orig, borderColor: "RULE" }) });
  }
  return out;
}

/** 要素 JSON から決定論的に複数バリアント候補を生成する（重複・元と同一の案を除外）。 */
export function generateVariants(element: unknown, maxCount = 6): ElementVariant[] {
  if (!isDict(element) || typeof element.type !== "string") return [];
  let raw: ElementVariant[];
  switch (element.type) {
    case "row":
    case "grid":
    case "stack":
      raw = containerVariants(element);
      break;
    case "table":
      raw = tableVariants(element);
      break;
    case "list":
      raw = listVariants(element);
      break;
    case "card":
      raw = singleCardVariants(element);
      break;
    case "stat":
      raw = singleStatVariants(element);
      break;
    case "flow":
      raw = flowVariants(element);
      break;
    case "text":
      raw = textVariants(element);
      break;
    case "bars":
      raw = barsVariants(element);
      break;
    case "image":
      raw = imageVariants(element);
      break;
    default:
      raw = [];
  }
  const out: ElementVariant[] = [];
  for (const v of raw) {
    if (deepEqual(v.value, element)) continue;
    if (out.some((prev) => prev.id === v.id || deepEqual(prev.value, v.value))) continue;
    out.push(v);
    if (out.length >= maxCount) break;
  }
  return out;
}

import { boxes, matchBoxes, type Box } from "../presentation/geometry.ts";

// biome-ignore lint: presentations.get の JSON は形がゆるい
type Obj = Record<string, any>;
/** 形の差。cause は直す場所: google は Google の挙動への合わせ込み、engine は共通の engine（行・表の高さの見積もり、はみ出し） */
export type Finding = { cause: "google" | "engine"; kind: "google-only" | "local-only" | "moved" | "off-page"; id: string; what: string };
export const TOLERANCE = 0.0025; // ページの幅・高さの 0.25%（960 pt で 2.4 pt、medium の 800 px で 2 px）
// ---- 形 ----
export const signedPt = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}`;

/** Google と手元の 1 ページの形の差。tol はページの幅・高さに対する割合 */
export function structureDiff(google: Obj, local: Obj, page: [number, number], tol = TOLERANCE): Finding[] {
  const [W, H] = page, tx = W * tol, ty = H * tol;
  const g = boxes(google), l = boxes(local), out: Finding[] = [];
  matchBoxes(g, l, tx, ty);
  const off = (b: Box) => b.x < -tx || b.y < -ty || b.x + b.w > W + tx || b.y + b.h > H + ty;
  for (const [id, b] of g) {
    const a = l.get(id);
    if (!a) {
      // ページ番号の枠など、レイアウトから受け継ぐ枠は Google だけが作る（simulatePresentation は作らない）
      out.push({ cause: "google", kind: "google-only", id, what: `${b.kind} only on Google` });
      continue;
    }
    const d = [b.x - a.x, b.y - a.y, b.w - a.w, b.h - a.h];
    if (Math.abs(d[0]!) > tx || Math.abs(d[2]!) > tx || Math.abs(d[1]!) > ty || Math.abs(d[3]!) > ty) {
      const what = ["x", "y", "w", "h"].flatMap((k, i) => (Math.abs(d[i]!) > (i % 2 ? ty : tx) ? [`${k} ${signedPt(d[i]!)}pt`] : [])).join(", ");
      // 表の高さは engine の行の見積もり、線は Google が接続先に合わせて引き直す位置
      out.push({ cause: b.kind === "table" ? "engine" : "google", kind: "moved", id, what: `${b.kind}: ${what}` });
    }
  }
  for (const [id, a] of l) if (!g.has(id)) out.push({ cause: "google", kind: "local-only", id, what: `${a.kind} only in local deck` });
  // 両方が同じように崩れても差には出ないので、はみ出しは出力ごとに見る
  for (const id of new Set([...g.keys(), ...l.keys()])) {
    const b = g.get(id), a = l.get(id), where = [b && off(b) && "Google", a && off(a) && "local"].filter(Boolean);
    if (where.length) out.push({ cause: "engine", kind: "off-page", id, what: `${(b ?? a)!.kind} extends off the page (${where.join(", ")})` });
  }
  return out;
}

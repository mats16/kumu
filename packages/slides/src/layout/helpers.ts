// SceneBuilder や Google Encoder が共有する純粋な補助関数・型（背景・札・スポットライト覆い・run ID）。
import { lum } from "@kumu/core/color";
import { roundHalfEven } from "@kumu/core/py";
import { DEFAULT_THEME_CONTEXT, hexOf, type ThemeContext } from "../theme.ts";

/** ページの背景（JSON の background。image は解いたパスか URL） */
export type Background = { image: string; fit?: "cover" | "contain"; overlay?: { color: string; opacity: number }; tone?: "dark" | "light" };
/** ページの右上の札。fill がなければ枠線だけの札（文字と枠の色はページの地の明るさで決まる） */
export type Badge = { text: string; fill?: string; color?: string };

/** spotlight の覆いの色と不透明度。色は黒に決め、暗さは不透明度だけで決める */
export const SPOTLIGHT = ["000000", 0.6] as const;

/** ページ（pw × ph in）から holes（[x, y, w, h] in）を除いた所を覆う四角。穴は外へ 1/12 in（6pt）の目に広げ、目の数の整数で切る。 */
export function veilRects(holes: [number, number, number, number][], pw: number, ph: number): [number, number, number, number][] {
  const G = 12, W = Math.round(pw * G), H = Math.round(ph * G);
  const cells = holes.map(([x, y, w, h]) => [Math.floor(x * G), Math.floor(y * G), Math.ceil((x + w) * G), Math.ceil((y + h) * G)] as const);
  const ys = [...new Set([0, H, ...cells.flatMap(([, y0, , y1]) => [y0, y1]).map((v) => Math.min(Math.max(v, 0), H))])].sort((a, b) => a - b);
  const out: [number, number, number, number][] = [];
  const put = (x0: number, y0: number, x1: number, y1: number) => {
    const up = out.find((r) => r[0] === x0 && r[2] === x1 && r[3] === y0);
    if (up) up[3] = y1;
    else out.push([x0, y0, x1, y1]);
  };
  for (const [i, y0] of ys.slice(0, -1).entries()) {
    const y1 = ys[i + 1]!;
    let x = 0;
    for (const [a, , b] of cells.filter(([, t, , u]) => t < y1 && u > y0).sort((p, q) => p[0] - q[0])) {
      if (a > x && x < W) put(x, y0, Math.min(a, W), y1);
      x = Math.max(x, b);
    }
    if (x < W) put(x, y0, W, y1);
  }
  return out.map(([x0, y0, x1, y1]) => [x0 / G, y0 / G, (x1 - x0) / G, (y1 - y0) / G]);
}

/** 背景の地の明るさ。tone を書かなければ overlay の色の明るさ、overlay もなければ null */
export const backgroundTone = (b: Background, theme: ThemeContext = DEFAULT_THEME_CONTEXT): "dark" | "light" | null =>
  b.tone ?? (b.overlay ? (lum(hexOf(b.overlay.color, theme)) < 0.179 ? "dark" : "light") : null);

let lastRun = 0;
/** Google 要求の物理 ID の先頭。ミリ秒の時刻で、同じプロセスの中でも繰り返さない。 */
export function newRun(): string {
  lastRun = Math.max(Date.now(), lastRun + 1);
  return `r${lastRun}`;
}

/** Google が図形の大きさを持つ形（3,000,000 EMU の正方形の縮尺を小数 4 けたに丸めた値）の pt。
 * 文字の枠の幅で行が決まるので、Google が持つ幅で行を決める（手元・ブラウザー・Google の行をそろえる） */
export function googleSize(pt: number): number {
  const emu = roundHalfEven(pt * 12700);
  return (roundHalfEven(emu / 3000000, 4) * 3000000) / 12700;
}

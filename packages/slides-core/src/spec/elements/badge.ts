// 部品に追従する札。位置は全要素を置いた後に解き、親の描画直後へ差し込む。
import { roundHalfEven } from "@kumu/core/py";
import { KumuError } from "@kumu/core/errors";
import { childOrigin, getOrigin, setOrigin, type SourceOrigin } from "@kumu/core/origin";
import { NUM, onGround } from "../../consts.ts";
import { BADGE_H, BADGE_PT, badgeW, PAGE_H, PAGE_W } from "../../layouts.ts";
import { cardTextFrames, numW, textEnvelope } from "../../measure.ts";
import { badgeInk } from "../../theme.ts";
import type { DrawCall, TextOptions } from "../draw.ts";
import { rectCross, rectIn, type Rect } from "../geometry.ts";
import { specColor, specMd, specPlain } from "../md.ts";
import { imageRatio } from "../image-meta.ts";
import type { ElementOf, R, SpecPage } from "../page.ts";
import { ELEMENT_BADGE, specCheck } from "../schema.ts";

type BadgeElement = ElementOf<"card" | "image">;
export type BadgeContainer = { loc: string; type: string };
export type PendingBadge = {
  e: BadgeElement; loc: string; rect: R; calls: DrawCall[];
  parent: BadgeContainer | null; bounds: R; origin?: SourceOrigin;
};

export function checkElementBadge(e: BadgeElement, loc: string): void {
  if (e.badge === undefined) return;
  const origin = getOrigin(e), at = `${loc}.badge`, b = typeof e.badge === "string" ? { text: e.badge } : e.badge;
  const source = origin && childOrigin(origin, "badge");
  specCheck(b, ELEMENT_BADGE, at, null, source);
  if (!b.text.trim() || /[\r\n\v\u2028\u2029]/u.test(b.text) || specPlain(specMd(b.text, undefined, at)) !== b.text)
    throw new KumuError(`${at}.text: 札の文字は空でない、記法なしの 1 行で書く（改行・<br>・**・リンク・\\ は書けない）`, typeof e.badge === "string" ? source : source && childOrigin(source, "text"));
}

// 角から離して置き、枠線の角の丸みを札で隠さない
const INSET = 0.2, CLEAR = 0.03;

/** 札の縦中央を上辺に合わせ、横へ最小限ずらし、次に下辺を試す。 */
export function resolveElementBadges(sp: SpecPage, chrome: Rect[] = []): void {
  if (!sp.badges.length) return;
  const solids = sp.solids();
  const result: { pending: PendingBadge; draw: DrawCall & TextOptions; band: number; fits: boolean; obstacles: Rect[]; minX: number }[] = [];
  const warning = (b: PendingBadge) => sp.warn(`${b.loc}.badge: 札が文字・印・ほかの部品かページの装飾に重なる、または枠内に収まらない。札や見出しの文字を短くするか、部品の幅・高さを広げる`, b.origin && childOrigin(b.origin, "badge"));
  for (const pending of sp.badges) {
    const { e, loc, calls, bounds } = pending;
    if (e.type === "image" && e.fit !== "cover") {
      const image = calls.find((c) => c.call === "image");
      // shortcut: URL・読めない画像形式は縦横比が分からず配置枠を使う。コンパイルへ画像寸法を渡せるようになったら追従する。
      const ratio = image && !/^https?:/.test(image.src) ? imageRatio(image.src, sp.env.fs) : null;
      if (ratio) {
        const [x, y, w, h] = pending.rect, iw = Math.min(w, h * ratio), ih = Math.min(h, w / ratio);
        pending.rect = [x + (w - iw) / 2, y + (h - ih) / 2, iw, ih];
      }
    }
    const [x, y, w, h] = pending.rect;
    const b = typeof e.badge === "string" ? { text: e.badge } : e.badge!;
    const bw = badgeW(b.text, sp.metrics);
    if (bw > w + 0.00001) throw new KumuError(`${loc}.badge: 札の幅 ${bw.toFixed(2)} in が部品の幅 ${w.toFixed(2)} in を超える。札の文字を短くするか、部品の幅を広げる`, pending.origin && childOrigin(pending.origin, "badge"));
    const parentFill = e.type === "card" ? e.backgroundColor ?? "CARD" : null;
    // 札は枠線の上に載るので、枠線（なければ塗りの縁）の色を引き継ぐ。縁と塗りが同じなら、縁の色の枠線札にして塗りと分ける
    const edge = e.type === "card" && parentFill ? e.borderColor ?? (parentFill === "CARD" ? "RULE" : parentFill) : null;
    const hex = (c: string) => sp.env.hexOf(specColor(c));
    const outlined = !b.backgroundColor && !!edge && hex(edge) === hex(parentFill!) && hex(edge) !== hex("CARD");
    const fill = b.backgroundColor ?? (outlined ? "CARD" : edge && hex(edge) !== hex(parentFill!) ? edge : "INVERSE");
    const shape = e.type === "card" ? e.shape ?? (e.accentBar ? "rectangle" : "round-rectangle") : sp.env.badgeShape;
    const inside: Rect[] = [];
    if (e.type === "card") for (const c of calls) {
      if (c.call === "card") {
        for (const frame of cardTextFrames({ ...c, h, hs: c.head_size }, sp.metrics)) {
          const r = textEnvelope(frame, sp.metrics);
          if (r) inside.push(r);
        }
      } else if (c.call === "text") {
        const r = textEnvelope(c, sp.metrics);
        if (r) inside.push(r);
      } else if (c.call === "icon") inside.push([c.x, c.y, c.size, c.size]);
      else if (c.call === "num") {
        const size = NUM[c.size ?? "medium"]![0], width = numW(c.n, c.size, c.shape, sp.metrics);
        inside.push([c.cx - width / 2, c.cy - size / 2, width, size]);
      } else if (c.call === "image") inside.push([c.x, c.y, c.w, c.h]);
    }
    const obstacles = [...inside, ...chrome, ...solids.filter(([l, , r]) => l !== loc && !rectIn(pending.rect, r)).map(([, , r]) => r), ...result.map((r) => [r.draw.x, r.draw.y, r.draw.w, r.draw.h] as Rect)];
    const inset = Math.min(INSET, Math.max(0, (w - bw) / 2));
    const minX = Math.max(x + inset, bounds[0], 0), maxX = Math.min(x + w - inset - bw, bounds[0] + bounds[2] - bw, PAGE_W - bw);
    const ys = [y - BADGE_H / 2, y + h - BADGE_H / 2];
    let bx = maxX, by = ys[0]!, band = 0, found = false;
    for (let i = 0; i < ys.length; i++) {
      const yy = ys[i]!;
      if (yy < Math.max(bounds[1], 0) || yy + BADGE_H > Math.min(bounds[1] + bounds[3], PAGE_H)) continue;
      let xx = maxX;
      for (;;) {
        const hits = obstacles.filter(([ox, oy, ow, oh]) => yy < oy + oh + CLEAR && oy - CLEAR < yy + BADGE_H && xx < ox + ow + CLEAR - 1e-8 && ox - CLEAR + 1e-8 < xx + bw);
        if (!hits.length || xx < minX) break;
        xx = Math.min(...hits.map(([ox]) => ox - CLEAR - bw));
      }
      if (xx >= minX - 0.000001) { bx = xx; by = yy; band = i; found = true; break; }
    }
    const draw: DrawCall & TextOptions = {
      call: "text", loc: `${loc}.badge`, x: bx, y: by, w: bw, h: BADGE_H,
      parts: b.text, fill: specColor(fill), ...(outlined ? { line: specColor(edge) } : {}), color: badgeInk(specColor(fill), specColor(onGround(fill)[0]), BADGE_PT, sp.env.theme),
      size: BADGE_PT, bold: true, align: "CENTER", valign: "MIDDLE", spacing: 100, fit: false,
      ...(shape === "rectangle" ? { kind: "RECTANGLE" } : shape === "pill" ? { radius: BADGE_H / 2 } : {}),
    };
    if (pending.origin) setOrigin(draw, childOrigin(pending.origin, "badge"));
    result.push({ pending, draw, band, fits: found, obstacles, minX });
  }
  const done = new Set<typeof result[number]>();
  for (const a of result) {
    if (done.has(a) || a.pending.parent && !["stack", "grid"].includes(a.pending.parent.type)) continue;
    const group = result.filter((b) => b.pending.parent?.loc === a.pending.parent?.loc
      && (b.pending.parent || b.pending.loc.replace(/\[\d+\]$/, "") === a.pending.loc.replace(/\[\d+\]$/, ""))
      && b.band === a.band && Math.abs(b.pending.rect[0] - a.pending.rect[0]) <= 0.01 && Math.abs(b.pending.rect[2] - a.pending.rect[2]) <= 0.01);
    const right = Math.min(...group.map((b) => b.draw.x + b.draw.w));
    for (const b of group) {
      b.draw.x = right - b.draw.w;
      done.add(b);
    }
  }
  const insert = new Map<DrawCall, DrawCall>();
  for (const b of result) {
    for (const key of ["x", "y", "w", "h"] as const) b.draw[key] = roundHalfEven(b.draw[key], 4);
    const r: R = [b.draw.x, b.draw.y, b.draw.w, b.draw.h];
    if (!b.fits || b.draw.x < b.minX - 0.0001 || b.obstacles.some((o) => rectCross(r, o)) || result.some((a) => a !== b && rectCross(r, [a.draw.x, a.draw.y, a.draw.w, a.draw.h]))) warning(b.pending);
    sp.badgeRects.push([b.draw.loc, "badge", r]);
    insert.set(b.pending.calls.at(-1)!, b.draw);
  }
  sp.out = sp.out.flatMap((c) => insert.has(c) ? [c, insert.get(c)!] : [c]);
}

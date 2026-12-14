// 書体のファイル（TrueType・OpenType）から、字の送り幅・kern と ascent・descent を読む。DOM も node のモジュールも使わないので、ブラウザでも動く。
import { KumuError } from "./errors.ts";

/** 字幅の表。widths は字（コードポイント 1 つ）→ 送り幅、kern は続く 2 字 → 1 つ目の送り幅の増減（どちらも upem の単位）。JSON にできるので、index.html に使う字だけを埋め込める */
export type Metrics = { family: string; weight: number; upem: number; ascent: number; descent: number; lineGap: number; widths: Record<string, number>; kern?: Record<string, number> };

export type Sfnt = { view: DataView; tables: Map<string, { offset: number; length: number }> };

export function sfnt(data: Uint8Array | ArrayBuffer): Sfnt {
  const u = data instanceof Uint8Array ? data : new Uint8Array(data);
  const view = new DataView(u.buffer, u.byteOffset, u.byteLength);
  const tag = (o: number) => String.fromCharCode(u[o]!, u[o + 1]!, u[o + 2]!, u[o + 3]!);
  const magic = view.byteLength >= 12 ? view.getUint32(0) : 0;
  if (magic !== 0x00010000 && tag(0) !== "OTTO" && tag(0) !== "true") throw new KumuError("Expected a TrueType or OpenType font file. Decompress WOFF or WOFF2 first.");
  const tables = new Map<string, { offset: number; length: number }>();
  for (let i = 0, n = view.getUint16(4); i < n; i++) {
    const o = 12 + i * 16;
    tables.set(tag(o), { offset: view.getUint32(o + 8), length: view.getUint32(o + 12) });
  }
  for (const t of ["head", "hhea", "hmtx", "cmap", "maxp"]) if (!tables.has(t)) throw new KumuError(`Missing ${t} table in font file`);
  return { view, tables };
}

/** コードポイント → 字形の番号（cmap の Unicode の表。format 12 があればそれ、なければ format 4） */
export function cmap({ view: v, tables }: Sfnt): Map<number, number> {
  const base = tables.get("cmap")!.offset, out = new Map<number, number>();
  const subs: { pid: number; eid: number; off: number; fmt: number }[] = [];
  for (let i = 0, n = v.getUint16(base + 2); i < n; i++) {
    const o = base + 4 + i * 8, off = base + v.getUint32(o + 4);
    subs.push({ pid: v.getUint16(o), eid: v.getUint16(o + 2), off, fmt: v.getUint16(off) });
  }
  const uni = (s: (typeof subs)[number]) => s.pid === 0 || (s.pid === 3 && (s.eid === 1 || s.eid === 10));
  const sub = subs.find((s) => uni(s) && s.fmt === 12) ?? subs.find((s) => uni(s) && s.fmt === 4);
  if (!sub) throw new KumuError("Font file has no Unicode cmap in format 4 or 12");
  const o = sub.off;
  if (sub.fmt === 12) {
    for (let i = 0, n = v.getUint32(o + 12); i < n; i++) {
      const g = o + 16 + i * 12, lo = v.getUint32(g), hi = v.getUint32(g + 4), gid = v.getUint32(g + 8);
      for (let c = lo; c <= hi; c++) out.set(c, gid + c - lo);
    }
    return out;
  }
  const seg = v.getUint16(o + 6) / 2, ends = o + 14, starts = ends + seg * 2 + 2, deltas = starts + seg * 2, ranges = deltas + seg * 2;
  for (let i = 0; i < seg; i++) {
    const end = v.getUint16(ends + i * 2), start = v.getUint16(starts + i * 2), delta = v.getInt16(deltas + i * 2), ro = ranges + i * 2, r = v.getUint16(ro);
    for (let c = start; c <= end && c !== 0xffff; c++) {
      const g = r === 0 ? c : v.getUint16(ro + r + (c - start) * 2);
      const gid = g === 0 && r !== 0 ? 0 : (g + delta) & 0xffff;
      if (gid) out.set(c, gid);
    }
  }
  return out;
}

/** GPOS の kern（pair 調整の 1 つ目の字の送り幅の増減）を、字形の番号の組 → upem の単位で読む。
 * shortcut: 用字系・言語で lookup を分けず、kern のどの feature の lookup も足す。用字系ごとに違う書体を渡すようになったら分ける */
export function gposKern({ view: v, tables }: Sfnt): Map<number, Map<number, number>> {
  const out = new Map<number, Map<number, number>>(), gpos = tables.get("GPOS")?.offset;
  if (gpos === undefined) return out;
  const u16 = (o: number) => v.getUint16(o);
  const features = gpos + u16(gpos + 6), lookups = gpos + u16(gpos + 8), want = new Set<number>();
  for (let i = 0; i < u16(features); i++) {
    const r = features + 2 + i * 6;
    if (String.fromCharCode(v.getUint8(r), v.getUint8(r + 1), v.getUint8(r + 2), v.getUint8(r + 3)) !== "kern") continue;
    const f = features + u16(r + 4);
    for (let j = 0; j < u16(f + 2); j++) want.add(u16(f + 4 + j * 2));
  }
  const glyphs = (o: number): number[] => { // Coverage の並び順の字形
    const g: number[] = [];
    if (u16(o) === 1) for (let i = 0; i < u16(o + 2); i++) g.push(u16(o + 4 + i * 2));
    else for (let i = 0; i < u16(o + 2); i++) for (let x = u16(o + 4 + i * 6); x <= u16(o + 6 + i * 6); x++) g.push(x);
    return g;
  };
  const classes = (o: number): Map<number, number> => {
    const m = new Map<number, number>();
    if (u16(o) === 1) for (let i = 0, s = u16(o + 2); i < u16(o + 4); i++) m.set(s + i, u16(o + 6 + i * 2));
    else for (let i = 0; i < u16(o + 2); i++) for (let x = u16(o + 4 + i * 6); x <= u16(o + 6 + i * 6); x++) m.set(x, u16(o + 8 + i * 6));
    return m;
  };
  const bits = (n: number) => { let c = 0; for (; n; n &= n - 1) c++; return c; };
  for (const li of [...want].sort((a, b) => a - b)) {
    const lk = lookups + u16(lookups + 2 + li * 2), seen = new Set<string>(), covered = new Set<number>(); // lookup の中では、先の subtable に当たった組を後で上書きしない
    for (let s = 0; s < u16(lk + 4); s++) {
      let st = lk + u16(lk + 6 + s * 2), type = u16(lk);
      if (type === 9) { type = u16(st + 2); st += v.getUint32(st + 4); }
      if (type !== 2) continue;
      const vf1 = u16(st + 4), vf2 = u16(st + 6), size = 2 * (bits(vf1) + bits(vf2)), at = 2 * bits(vf1 & 3);
      const delta = (o: number) => vf1 & 4 ? v.getInt16(o + at) : 0;
      const add = (a: number, b: number, d: number) => {
        const k = `${a},${b}`;
        if (covered.has(a) || seen.has(k)) return;
        seen.add(k);
        if (!d) return;
        if (!out.has(a)) out.set(a, new Map());
        out.get(a)!.set(b, (out.get(a)!.get(b) ?? 0) + d);
      };
      const cov = glyphs(st + u16(st + 2));
      if (u16(st) === 1) cov.forEach((a, i) => {
        const ps = st + u16(st + 10 + i * 2);
        for (let j = 0; j < u16(ps); j++) { const r = ps + 2 + j * (2 + size); add(a, u16(r), delta(r + 2)); }
      });
      else if (u16(st) === 2) {
        const c1 = classes(st + u16(st + 8)), c2 = classes(st + u16(st + 10)), n2 = u16(st + 14);
        const by2 = new Map<number, number[]>();
        for (let g = 0; g < u16(tables.get("maxp")!.offset + 4); g++) {
          const c = c2.get(g) ?? 0;
          if (!by2.has(c)) by2.set(c, []);
          by2.get(c)!.push(g);
        }
        for (const a of cov) {
          if (covered.has(a)) continue;
          for (const [c, bs] of by2) {
            const d = delta(st + 16 + ((c1.get(a) ?? 0) * n2 + c) * size);
            if (d) for (const b of bs) add(a, b, d);
          }
          // format 2 は class 0 も含む全ての後続字形に一致する。0 の組を展開せず、後の subtable を止める
          covered.add(a);
        }
      }
    }
  }
  return out;
}

/** 字幅の表を読む。family・weight は呼ぶ側の名前（書体の中の名前は見ない） */
export function readFont(data: Uint8Array | ArrayBuffer, family: string, weight: number): Metrics {
  const f = sfnt(data), v = f.view, t = (k: string) => f.tables.get(k)!.offset;
  const upem = v.getUint16(t("head") + 18), hhea = t("hhea");
  const nh = v.getUint16(hhea + 34), hmtx = t("hmtx");
  const adv = (g: number) => v.getUint16(hmtx + Math.min(g, nh - 1) * 4);
  const widths: Record<string, number> = {}, chars = new Map<number, string[]>();
  for (const [c, g] of cmap(f)) {
    const s = String.fromCodePoint(c);
    widths[s] = adv(g);
    chars.set(g, [...(chars.get(g) ?? []), s]);
  }
  const kern: Record<string, number> = {};
  for (const [a, m] of gposKern(f)) for (const [b, d] of m) for (const x of chars.get(a) ?? []) for (const y of chars.get(b) ?? []) kern[x + y] = d;
  return { family, weight, upem, ascent: v.getInt16(hhea + 4), descent: -v.getInt16(hhea + 6), lineGap: v.getInt16(hhea + 8), widths, kern };
}

/** 使う字だけの字幅の表（index.html に埋め込む） */
export function pickWidths(m: Metrics, text: Iterable<string>): Metrics {
  const widths: Record<string, number> = {}, kern: Record<string, number> = {};
  for (const c of text) if (c in m.widths) widths[c] = m.widths[c]!;
  for (const [k, d] of Object.entries(m.kern ?? {})) { const [a, b] = [...k]; if (a! in widths && b! in widths) kern[k] = d; }
  return { ...m, widths, kern };
}

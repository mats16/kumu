// ブラウザーの画像復号器を使わず、ヘッダから寸法を読む。
export type ImageSize = { w: number; h: number };
export type ImageFormat = "png" | "gif" | "jpeg" | "webp" | "svg";

/** 形式の許可は呼び出し側が決める。未対応・壊れたヘッダ・寸法のない画像は null。 */
export function imageSize(b: Uint8Array, o: { allow: readonly ImageFormat[] }): ImageSize | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const text = (a: number, n: number) => String.fromCharCode(...b.subarray(a, a + n));
  let format: ImageFormat, w = 0, h = 0;
  if (b.length >= 24 && text(0, 8) === "\x89PNG\r\n\x1a\n") {
    format = "png"; w = v.getUint32(16); h = v.getUint32(20);
  } else if (b.length >= 10 && /^GIF8[79]a$/.test(text(0, 6))) {
    format = "gif"; w = v.getUint16(6, true); h = v.getUint16(8, true);
  } else if (b.length >= 25 && text(0, 4) === "RIFF" && text(8, 4) === "WEBP") {
    format = "webp";
    const kind = text(12, 4);
    if (kind === "VP8X" && b.length >= 30) { w = 1 + (v.getUint32(24, true) & 0xffffff); h = 1 + b[27]! + (b[28]! << 8) + (b[29]! << 16); }
    else if (kind === "VP8 " && b.length >= 30) { w = v.getUint16(26, true) & 0x3fff; h = v.getUint16(28, true) & 0x3fff; }
    else if (kind === "VP8L") { const bits = v.getUint32(21, true); w = (bits & 0x3fff) + 1; h = ((bits >>> 14) & 0x3fff) + 1; }
  } else if (b[0] === 0xff && b[1] === 0xd8) {
    format = "jpeg";
    for (let i = 2; i + 8 < b.length;) {
      if (b[i++] !== 0xff) continue;
      const marker = b[i++]!;
      if (marker === 0xff) { i--; continue; }
      if (marker === 0xd9 || marker === 0xda) break;
      const n = v.getUint16(i);
      if (n < 2 || i + n > b.length) break;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        if (n < 7) break;
        h = v.getUint16(i + 3); w = v.getUint16(i + 5); break;
      }
      i += n;
    }
  } else {
    format = "svg";
    const head = text(0, 4096);
    const m = /viewBox="[\d.\-]+[ ,]+[\d.\-]+[ ,]+([\d.]+)[ ,]+([\d.]+)"/.exec(head);
    const units: Record<string, number> = { "": 1, px: 1, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6, pt: 96 / 72, pc: 16 };
    const length = (name: string): number | null => {
      const match = new RegExp(`<svg[^>]*\\s${name}\\s*=\\s*(["'])\\s*((?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:e[+-]?\\d+)?)\\s*(px|in|cm|mm|q|pt|pc)?\\s*\\1`, "i").exec(head);
      return match ? Number(match[2]) * units[(match[3] ?? "").toLowerCase()]! : null;
    };
    const width = length("width"), height = length("height");
    if (width !== null && height !== null) [w, h] = [width, height];
    else if (m) [w, h] = [Number(m[1]), Number(m[2])];
  }
  return o.allow.includes(format) && Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 ? { w, h } : null;
}

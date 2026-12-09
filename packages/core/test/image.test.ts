import { expect, test } from "bun:test";
import { imageSize, type ImageFormat } from "../src/image.ts";

const png = new Uint8Array(24);
png.set([137, 80, 78, 71, 13, 10, 26, 10]);
new DataView(png.buffer).setUint32(16, 640); new DataView(png.buffer).setUint32(20, 480);
const gif = new Uint8Array([71, 73, 70, 56, 57, 97, 128, 2, 224, 1]);
const jpeg = new Uint8Array([255, 216, 255, 192, 0, 7, 8, 1, 224, 2, 128]);
const webp = new Uint8Array(30);
webp.set(new TextEncoder().encode("RIFF")); webp.set(new TextEncoder().encode("WEBPVP8X"), 8);
webp.set([127, 2, 0, 223, 1, 0], 24);
const svg = new TextEncoder().encode('<svg viewBox="0 0 640 480"></svg>');

test.each([["png", png], ["gif", gif], ["jpeg", jpeg], ["webp", webp], ["svg", svg]] as [ImageFormat, Uint8Array][])("%s の寸法は許可した形式でだけ読め、配列のオフセットも守る", (format, bytes) => {
  const padded = new Uint8Array(bytes.length + 6); padded.set(bytes, 3);
  expect(imageSize(padded.subarray(3, -3), { allow: [format] })).toEqual({ w: 640, h: 480 });
  expect(imageSize(bytes, { allow: [] })).toBeNull();
});

test("途中で切れたヘッダとゼロ寸法は例外を出さず null にする", () => {
  for (const bytes of [png, gif, jpeg, webp]) {
    for (let n = 0; n < bytes.length; n++) expect(() => imageSize(bytes.subarray(0, n), { allow: ["png", "gif", "jpeg", "webp"] })).not.toThrow();
  }
  expect(imageSize(new TextEncoder().encode('<svg width="0" height="20"></svg>'), { allow: ["svg"] })).toBeNull();
  expect(imageSize(new Uint8Array(24), { allow: ["png"] })).toBeNull();
});


test("SVG の寸法は viewBox より viewport を優先する", () => {
  for (const units of ["", "px"]) {
    const bytes = new TextEncoder().encode(`<svg width="100${units}" height="200${units}" viewBox="0 0 200 100" preserveAspectRatio="none"></svg>`);
    expect(imageSize(bytes, { allow: ["svg"] })).toEqual({ w: 100, h: 200 });
  }
});

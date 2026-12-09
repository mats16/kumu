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

test("SVG の絶対単位は 96dpi の画素に直し、相対単位は viewBox に戻る", () => {
  const size = (dimensions: string) => imageSize(new TextEncoder().encode(`<svg ${dimensions} viewBox="0 0 100 100"></svg>`), { allow: ["svg"] });
  for (const [unit, value] of [["", 96], ["px", 96], ["in", 1], ["cm", 2.54], ["mm", 25.4], ["Q", 101.6], ["pt", 72], ["pc", 6]] as const) {
    const s = size(`width="${value * 2}${unit}" height="${value}${unit}"`)!;
    expect(s.w).toBeCloseTo(192);
    expect(s.h).toBeCloseTo(96);
  }
  expect(size("width='4in' height='144pt'")).toEqual({ w: 384, h: 192 });
  expect(size('width=" 4e0in " height=" 2IN "')).toEqual({ w: 384, h: 192 });
  for (const unit of ["%", "em", "rem"]) expect(size(`width="4${unit}" height="2${unit}"`)).toEqual({ w: 100, h: 100 });
  for (const dimensions of ['width="0in" height="2in"', 'width="1e999in" height="2in"']) expect(size(dimensions)).toBeNull();
});

test("SVG の寸法と viewBox は文書ルートだけから読み、子や別属性の文字列を混ぜない", () => {
  const size = (svg: string) => imageSize(new TextEncoder().encode(svg), { allow: ["svg"] });
  const child = '<svg width="1in" height="1in" viewBox="0 0 1 1"/>';
  for (const dimensions of ['width="100%" height="100%"', 'width="4in"', 'height="2in"', ""]) {
    for (const prefix of ["", '\uFEFF<?xml version="1.0"?>', `<!-- ${child} -->`, `<?meta ${child} ?>`,
      '<!DOCTYPE svg SYSTEM "example>file.dtd">', `<!DOCTYPE svg [<!-- ] > --> <!ENTITY sample '${child}'>]>`]) {
      expect(size(`${prefix}<svg ${dimensions} viewBox='0 0 200 100'>${child}</svg>`)).toEqual({ w: 200, h: 100 });
    }
  }
  expect(size(`<svg>${child}</svg>`)).toBeNull();
  expect(size(`<svg width="4in">${child}</svg>`)).toBeNull();
  expect(size(`<svg width="4in" height="2in">${child}</svg>`)).toEqual({ w: 384, h: 192 });
  expect(size(`<svg data-note=" > width='1in' height='1in' viewBox='0 0 1 1' " viewBox="0 0 200 100">${child}</svg>`)).toEqual({ w: 200, h: 100 });
  expect(size(`<svg data-note="${"x".repeat(4096)}" width="4in" height="2in">${child}</svg>`)).toEqual({ w: 384, h: 192 });
});


test("SVG の長い開始タグと前置きは属性順にかかわらず読み、本文には進まない", () => {
  const size = (svg: string) => imageSize(new TextEncoder().encode(svg), { allow: ["svg"] });
  const note = `data-note="${"あ".repeat(5000)}"`;
  for (const attrs of [`viewBox="0 0 200 100" ${note}`, `${note} viewBox="0 0 200 100"`]) {
    for (const prefix of ["", `<!-- ${"x".repeat(5000)} -->`]) {
      expect(size(`${prefix}<svg ${attrs}>不正な本文 &unknown;<svg width="1" height="1"/>`)).toEqual({ w: 200, h: 100 });
    }
  }
  expect(size('<svg viewBox="0 0 200 100"')).toBeNull();
});

test("SVG のルートは名前空間を解決し、寸法には名前空間のない属性だけを使う", () => {
  const size = (svg: string) => imageSize(new TextEncoder().encode(svg), { allow: ["svg"] });
  const ns = 'xmlns:s="http://www.w3.org/2000/svg"';
  for (const attrs of [`${ns} viewBox="0 0 200 100"`, `viewBox="0 0 200 100" ${ns}`]) {
    expect(size(`<s:svg ${attrs}/>`)).toEqual({ w: 200, h: 100 });
  }
  expect(size('<svg xmlns="http://www.w3.org/2000/svg" width="4in" height="2in"/>')).toEqual({ w: 384, h: 192 });
  expect(size(`<s:svg ${ns} s:width="1" s:height="1" viewBox="0 0 200 100"/>`)).toEqual({ w: 200, h: 100 });
  expect(size('<svg width="&#52;in" height="&#x32;in"/>')).toEqual({ w: 384, h: 192 });
  for (const svg of [
    '<s:svg viewBox="0 0 200 100"/>',
    '<s:svg xmlns:s="urn:other" viewBox="0 0 200 100"/>',
    '<svg xmlns="urn:other" viewBox="0 0 200 100"/>',
    '<root><svg viewBox="0 0 200 100"/></root>',
    '<svg viewBox="0 0 200 100" viewBox="0 0 1 1"/>',
    '<svg width="&unknown;" height="2"/>',
  ]) expect(size(svg)).toBeNull();
});

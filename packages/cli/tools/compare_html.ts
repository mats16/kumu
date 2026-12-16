// compare --browser は SVG を描くため、HTML の差は単体ビューアを同じ解像度で撮って測る。
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { imagePixels } from "@kumu/render/raster";
import { mismatch } from "@kumu/slides-google/compare/pixels";
import { readReference } from "@kumu/slides-google/compare/reference";
import { TOLERANCE } from "@kumu/slides-google/compare/structure";
import { openChrome } from "../test/live-server.ts";

const [, , dir, reference] = process.argv;
if (!dir || !reference) throw Error("Usage: bun packages/cli/tools/compare_html.ts <viewer-and-webp-dir> <google-dir>");
const { images } = readReference(reference);
const profile = mkdtempSync(join(tmpdir(), "kumu-html-compare-"));
try {
  const chrome = await openChrome(profile);
  try {
    for (const { page, data } of images) {
      const google = await imagePixels(data);
      const { width, height } = google;
      if (width * 9 !== height * 16) throw Error("Use large or medium Google images with a 16:9 viewport.");
      await chrome.send("Emulation.setDeviceMetricsOverride", { width: width + 24, height: height + 24, deviceScaleFactor: 1, mobile: false });
      await chrome.open(pathToFileURL(join(dir, "index.html")).href + "?page=" + page + "#p" + page);
      await chrome.until('document.querySelector(".kumu-html-page")?.checkVisibility({visibilityProperty:true})', "No visible HTML slide");
      const count = await chrome.evaluate<number>('JSON.parse(document.querySelector("#kumu-data").textContent).deck.pages.length');
      if (page > count || page < 1) throw Error("Missing viewer page " + page);
      const name = "p-" + String(page).padStart(String(Math.max(count, 10)).length, "0");
      const webp = await imagePixels(readFileSync(join(dir, name + ".webp")));
      const rect = await chrome.evaluate<DOMRect>(`(async () => {
        document.querySelectorAll(".kumu-viewer-ui,.kumu-viewer-mark").forEach(e => e.style.display="none");
        const slide = document.querySelector(".kumu-html-page");
        await document.fonts.ready;
        await Promise.all([...slide.shadowRoot.querySelectorAll("img")].map(i => i.decode()));
        return slide.getBoundingClientRect().toJSON();
      })()`);
      if (Math.abs(rect.width - width) > 0.1 || Math.abs(rect.height - height) > 0.1) throw Error("Unexpected viewport " + JSON.stringify(rect));
      const capture = await chrome.send("Page.captureScreenshot", { format: "png", clip: { x: rect.x, y: rect.y, width, height, scale: 1 } });
      const bytes = Buffer.from((capture.result as { data: string }).data, "base64");
      const html = await imagePixels(bytes);
      if ([html, webp].some(p => p.width !== width || p.height !== height)) throw Error("Size mismatch on " + name);
      writeFileSync(join(dir, "html-" + name + ".png"), bytes);
      const diff = (a: typeof html, b: typeof html) =>
        mismatch(a, b, Math.ceil(width * TOLERANCE), Math.ceil(height * TOLERANCE)).reduce((s, v) => s + v, 0) / (width * height);
      console.log(JSON.stringify({ page, width, height, htmlGoogle: diff(html, google), htmlWebp: diff(html, webp), webpGoogle: diff(webp, google) }));
    }
  } finally { await chrome.close(); }
} finally { rmSync(profile, { recursive: true, force: true }); }

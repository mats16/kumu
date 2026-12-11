// Docs のローカル出力だけを結ぶ。docs-core と docs-google は描画パッケージを読まない。
import { fontsCacheDir } from "@kumu/core/home";
import { nodeFs } from "@kumu/core/fs-node";
import { Faces } from "@kumu/core/scene";
import { lintDocumentLayout } from "@kumu/docs-core/layout-lint";
import { lintDocument, RULES, suppressDocDiagnostics, type Diagnostic } from "@kumu/docs-core/lint";
import { paginateDocument } from "@kumu/docs-core/paginate";
import { resolveImageSizes } from "@kumu/docs-core/images";
import type { DocumentIR, DocumentWarning } from "@kumu/docs-core/doc";
import { fetchFonts, fontMetrics } from "@kumu/slides-render/raster";
import { imageResolver, toHtml, viewerInput } from "@kumu/slides-render/html";
export async function documentPreview(doc: DocumentIR, options: { fontsDir?: string; iconsDir?: string | null; copyright?: string; warn?: (w: DocumentWarning) => void } = {}) {
  const images = new Map<string, Promise<{ data: ArrayBuffer; headers: Headers }>>();
  const fetchImage = async (url: string, init?: RequestInit): Promise<Response> => {
    if (!images.has(url)) images.set(url, (async () => {
      const r = await fetch(url, init);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return { data: await r.arrayBuffer(), headers: r.headers };
    })());
    const { data, headers } = await images.get(url)!;
    return new Response(data, { headers });
  };
  const fonts = await fetchFonts(options.fontsDir ?? fontsCacheDir(), [...new Set([doc.theme.font, doc.theme.mono])]);
  const raw = lintDocument(doc).diagnostics;
  const imageSizes = await resolveImageSizes(doc, nodeFs(), (w) => {
    raw.push({ rule: w.rule!, severity: "warn", label: RULES[w.rule!]!.label, message: w.message, origin: w.origin });
    options.warn?.(w);
  }, fetchImage);
  const paginated = paginateDocument(doc, new Faces(fontMetrics(fonts)), imageSizes, options);
  raw.push(...lintDocumentLayout(paginated, { tb: doc.theme.marginTb * 72 / 25.4, lr: doc.theme.marginLr * 72 / 25.4 }));
  const { diagnostics, suppressed } = suppressDocDiagnostics(raw, doc.suppress, { file: doc.manifestFile, hasLayout: true, hasTemplate: false, hasDocument: false });
  const toScene = (d: Diagnostic) => ({ ...d, page: d.page ?? 0, layer: d.rule.startsWith("layout/") ? "layout" as const : "json" as const });
  const scene = { ...paginated, diagnostics: diagnostics.map(toScene) };
  const sceneSuppressed = suppressed.map((d) => ({ ...toScene(d), reason: d.reason, scope: d.scope, ...(d.match ? { match: d.match } : {}) }));
  const resolveImage = await imageResolver(scene, nodeFs(), fetchImage, { iconsDir: options.iconsDir });
  return {
    scene, fonts, resolveImage,
    html: () => toHtml(scene, { fonts, resolveImage, diagnostics: scene.diagnostics, suppressed: sceneSuppressed }),
    // kumu-docs serve は書体を埋め込まず、画面が Google Fonts から読む（保存のたびに WOFF2 を作らない）
    input: () => viewerInput(scene, { resolveImage, diagnostics: scene.diagnostics, suppressed: sceneSuppressed, webFonts: true }),
  };
}

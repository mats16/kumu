// Docs のローカル出力だけを結ぶ。docs-core と docs-google は描画パッケージを読まない。
import { fontsCacheDir } from "@kumu/core/home";
import { nodeFs } from "@kumu/core/fs-node";
import { Faces } from "@kumu/core/scene";
import { lintDocumentLayout } from "@kumu/docs-core/layout-lint";
import { paginateDocument } from "@kumu/docs-core/paginate";
import { resolveImageSizes } from "@kumu/docs-core/images";
import type { DocumentIR, DocumentWarning } from "@kumu/docs-core/doc";
import { fetchFonts, fontMetrics } from "@kumu/slides-render/raster";
import { imageResolver, toHtml } from "@kumu/slides-render/html";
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
  const imageSizes = await resolveImageSizes(doc, nodeFs(), options.warn, fetchImage);
  const paginated = paginateDocument(doc, new Faces(fontMetrics(fonts)), imageSizes, options);
  const diagnostics = lintDocumentLayout(paginated, { tb: doc.theme.marginTb * 72 / 25.4, lr: doc.theme.marginLr * 72 / 25.4 });
  const scene = { ...paginated, diagnostics: diagnostics.map((d) => ({ ...d, page: d.page ?? 0, layer: "layout" as const })) };
  const resolveImage = await imageResolver(scene, nodeFs(), fetchImage, { iconsDir: options.iconsDir });
  return { scene, fonts, resolveImage, html: () => toHtml(scene, { fonts, resolveImage, diagnostics: scene.diagnostics }) };
}

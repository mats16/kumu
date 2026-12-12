import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { writeFileAtomic } from "@kumu/core/home";
import type { LoadOptions } from "@kumu/slides-core/layout/compile-scene";
import { parseJson } from "@kumu/core/json";
import { esc } from "@kumu/render/svg";
import { VARIANTS_CSS, VARIANTS_JS } from "../live/web.gen.ts";
import type { CompareData, EvaluatedSet, CompareDiagnostic } from "./evaluate.ts";
import { applyVariantPatch } from "./target.ts";

export type VariantManifest = {
  version: 1;
  deckFile: string;
  file: string;
  target: string;
  pointer: string;
  page: number;
  baseHash: string;
  lastApplied?: { variantId: string; hash: string };
  original: { value: unknown; errors: number; warnings: number; diagnostics: CompareDiagnostic[] };
  variants: {
    id: string;
    label: string;
    description: string;
    value: unknown;
    errors: number;
    warnings: number;
    deltaErrors: number;
    deltaWarnings: number;
    diagnostics: CompareDiagnostic[];
  }[];
  rejected: { id: string; label: string; error: string }[];
};

const cspSha = (s: string): string => `'sha256-${createHash("sha256").update(s).digest("base64")}'`;

/** EvaluatedSet から 1 ファイルの自己完結比較 HTML（file:// とチャットプレビュー対応・厳格 CSP）を生成する。 */
function renderCompareHtml(result: EvaluatedSet): string {
  const fontCss = result.fonts.map((f) =>
    `@font-face{font-family:'${f.family.replace(/['\\]/g, "")}';font-weight:${f.weight};src:url(data:font/woff2;base64,${f.woff2}) format('woff2')}`,
  ).join("");
  const css = fontCss + VARIANTS_CSS;
  const js = VARIANTS_JS.replace(/<\/script/gi, "<\\/script");
  const payload: CompareData = {
    title: result.title,
    target: result.target,
    file: result.file,
    pointer: result.pointer,
    page: result.page,
    original: result.original,
    variants: result.variants,
    rejected: result.rejected,
  };
  const data = JSON.stringify(payload).replace(/</g, "\\u003c");
  const csp = [`default-src 'none'`, `script-src ${cspSha(js)}`, `style-src ${cspSha(css)}`, `font-src data:`, `img-src data:`].join("; ");
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp.replace(/"/g, "&quot;")}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(result.title ?? `p.${result.page} ${result.target} — kumu variants`)}</title>
<style>${css}</style></head>
<body><div id="app"></div>
<script type="application/json" id="kumu-boot">${data}</script>
<script>${js}</script>
</body></html>
`;
}

/** EvaluatedSet から manifest.json と index.html を outDir に書き出す。 */
export function writeVariantOutput(deckFile: string, outDir: string, result: EvaluatedSet): { html: string; manifest: string; manifestData: VariantManifest } {
  mkdirSync(outDir, { recursive: true });
  const htmlPath = resolve(join(outDir, "index.html"));
  const manifestPath = resolve(join(outDir, "manifest.json"));
  const manifestData: VariantManifest = {
    version: 1,
    deckFile: resolve(deckFile),
    file: result.file,
    target: result.target,
    pointer: result.pointer,
    page: result.page,
    baseHash: result.baseHash,
    original: { value: result.original.value, errors: result.original.errors, warnings: result.original.warnings, diagnostics: result.original.diagnostics },
    variants: result.variants.map((v) => ({
      id: v.id, label: v.label, description: v.description, value: v.value,
      errors: v.errors, warnings: v.warnings, deltaErrors: v.deltaErrors ?? 0, deltaWarnings: v.deltaWarnings ?? 0, diagnostics: v.diagnostics,
    })),
    rejected: result.rejected ?? [],
  };
  writeFileSync(htmlPath, renderCompareHtml(result), "utf8");
  writeFileSync(manifestPath, JSON.stringify(manifestData, null, 2) + "\n", "utf8");
  return { html: htmlPath, manifest: manifestPath, manifestData };
}

/** manifest.json から指定バリアント（または original）をソースへ安全に反映する。 */
export function applyManifestVariant(
  deckFile: string,
  manifestPath: string,
  variantId: string,
  loadOpts: LoadOptions,
): { file: string; target: string; pointer: string; variant: string; hash: string } {
  const absManifest = resolve(manifestPath);
  if (!existsSync(absManifest)) throw new KumuError(`--apply ${manifestPath}: manifest.json が見つからない`);
  let manifest: VariantManifest;
  try { manifest = parseJson(readFileSync(absManifest, "utf8")) as VariantManifest; }
  catch (e) { throw new KumuError(`--apply ${manifestPath}: manifest.json が読めない（${(e as Error).message}）`); }
  if (!manifest || manifest.version !== 1 || typeof manifest.file !== "string" || typeof manifest.pointer !== "string") {
    throw new KumuError(`--apply ${manifestPath}: kumu variants が出力した manifest.json ではない`);
  }
  const chosen = variantId === "original"
    ? { id: "original", value: manifest.original.value }
    : manifest.variants.find((v) => v.id === variantId);
  if (!chosen) {
    const names = ["original", ...manifest.variants.map((v) => v.id)].join("・");
    throw new KumuError(`--variant "${variantId}": manifest にない（選べるもの: ${names}）`);
  }
  const expectedHash = manifest.lastApplied?.hash ?? manifest.baseHash;
  const applied = applyVariantPatch(deckFile, { file: manifest.file, pointer: manifest.pointer, value: chosen.value, baseHash: expectedHash }, loadOpts);
  manifest.lastApplied = { variantId: chosen.id, hash: applied.newHash };
  writeFileAtomic(absManifest, JSON.stringify(manifest, null, 2) + "\n");
  return { file: applied.file, target: manifest.target, pointer: applied.pointer, variant: chosen.id, hash: applied.newHash };
}

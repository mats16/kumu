// index.html の中で動く入口（html.ts がまとめて埋め込む）。埋め込んだ JSON を読み、browser と viewer で描く。
import type { SceneDiagnostic, SceneSuppressedDiagnostic } from "@kumu/core/scene";
import { createRenderer } from "./renderer.ts";
import { mountViewer } from "./viewer.ts";

const data = JSON.parse(document.getElementById("kumu-data")!.textContent!) as { deck: Parameters<typeof mountViewer>[1]; images: Record<string, string>; diagnostics: SceneDiagnostic[]; suppressed?: SceneSuppressedDiagnostic[] };
// 書体は html.ts が @font-face で埋め込む（file:// でもネットなしで開く）。Google Fonts には繋がない
const renderer = createRenderer({ resolveImage: (u) => data.images[u] ?? null, webFonts: false });
mountViewer(document.getElementById("kumu-root")!, data.deck, { renderer, diagnostics: data.diagnostics, suppressed: data.suppressed });

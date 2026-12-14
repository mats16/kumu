// アプリ（webview）と CLI が共有する、JSON を SceneDeck IR へ組む入口（kumu/compile）。
// DOM にも、ホストのファイルにも、ネットにも触らない。Node でもブラウザーでも同一に動く。
// 描くのは kumu/viewer（createRenderer・mountViewer）。wasm（resvg・WebP）・Google API・lint は入れない。
import { KumuError } from "@kumu/core/errors";
import { rootOrigin } from "@kumu/core/origin";
import { SCENE_FORMAT, type SceneDeck, type SceneDiagnostic, type SceneSuppressedDiagnostic } from "@kumu/core/scene";
import { compileToSceneDetailed, type DeckInput, type LoadOptions } from "./layout/compile-scene.ts";
import { FileInputError, memoryFs, overlayFs, trackingFs, type VirtualFS } from "@kumu/core/fs";

export { memoryFs, overlayFs, SCENE_FORMAT, trackingFs };
export type { DeckInput, SceneDeck, SceneDiagnostic, SceneSuppressedDiagnostic, VirtualFS };
export type Diagnostic = SceneDiagnostic;
export { defineComposer, QUIET_RULES, type Composer, type Component, type ElementJson, type BuiltinElementJson, type ExpandContext, type PageChrome, type PageExpandContext, type Chapter, type PageType } from "@kumu/elements/composer";

export type CompileOptions = Omit<LoadOptions, "run">;
export type CompileResult = {
  /** 組んだデッキ（SceneDeck<"estimated"> IR）。組めなければ null（diagnostics に build/spec-error の指摘がある） */
  scene: SceneDeck<"estimated"> | null;
  /** 形の誤り（build/spec-error）と組むときの警告（build/warning）。AST の origin から直接 path・file を付ける */
  diagnostics: SceneDiagnostic[];
};

/** origin から path・file を付ける（lint・CLI の index.html も同じ形にする） */
export function enrichDiagnostic(d: SceneDiagnostic): SceneDiagnostic {
  if (!d.origin) return d;
  const base = rootOrigin(d.origin);
  return {
    ...d,
    path: d.path ?? base.pointer,
    ...(base.file !== undefined && d.file === undefined ? { file: base.file } : {}),
  };
}

/** JSON のデッキ（値か、files / fs の中のパス）を SceneDeck<"estimated"> へ組む。
 * ホストのファイルもネットも使わない（fs 未指定時は memoryFs を使い、渡された files だけを読む）。 */
export async function compileDeck(input: DeckInput, o: CompileOptions): Promise<CompileResult> {
  try {
    const { scene } = compileToSceneDetailed(input, { ...o, fs: o.fs ?? memoryFs() });
    const diagnostics = scene.diagnostics.map(enrichDiagnostic);
    return { scene: { ...scene, diagnostics }, diagnostics };
  } catch (e) {
    const message = e instanceof KumuError ? e.message : `Build failed (${e instanceof Error ? e.message : String(e)})`;
    if (e instanceof FileInputError) {
      return {
        scene: null,
        diagnostics: [{ rule: "build/spec-error", layer: "json", severity: "error", page: 0, message, where: e.where, file: e.file, path: "", origin: e.origin }],
      };
    }
    const origin = e instanceof KumuError ? e.origin : undefined;
    // 形の誤りの文は「場所: 直し方」で書く。人が読む場所（where）は頭の部分
    // shortcut: 文の頭を場所として読む。KumuError が場所を持つようになったら外す
    const at = message.indexOf(": ");
    return {
      scene: null,
      diagnostics: [enrichDiagnostic({ rule: "build/spec-error", layer: "json", severity: "error", page: 0, message, ...(at > 0 ? { where: message.slice(0, at) } : {}), ...(origin ? { origin } : {}) })],
    };
  }
}

import type { CanvasScene } from "@kumu/core/canvas";
import type { SceneDeck, SceneDiagnostic, SceneSuppressedDiagnostic } from "@kumu/core/scene";

/** 見せるデッキのデータ。`kumu html` の index.html が埋め込む JSON と、`kumu live` が送るものと同じ形 */
export type ViewerInput = {
  htmlPages?: HtmlPage[];
  deck: SceneDeck;
  /** 画像の参照 → data: URL か https: URL（`kumu html` と同じ）。ない画像は描かずに警告にする */
  images?: Record<string, string>;
  diagnostics?: SceneDiagnostic[];
  suppressed?: SceneSuppressedDiagnostic[];
  /** false なら Google Fonts に繋がず、ページの @font-face だけを使う（`kumu html` は書体を埋め込むので false） */
  webFonts?: boolean;
};

/** 見せる Canvas のデータ。`kumu html canvas.json` の index.html が埋め込む JSON と、`kumu live` が送るものと同じ形 */
export type CanvasInput = {
  canvas: CanvasScene;
  /** 画像の参照 → data: URL か https: URL */
  images?: Record<string, string>;
  /** 組んだ図と画像の版（`kumu live` が指示に添えて、表示中の図を確かめる） */
  revision?: string;
};

/** 原稿の構造を保ち、表示に必要な属性と解決済みの CSS だけを渡す。 */
export type HtmlPart = {
  source?: { tag: string; line: number; range: readonly [number, number]; id?: string };
  tag: string;
  style: Record<string, string>;
  children: (HtmlPart | string)[];
  href?: string;
  src?: string;
  icon?: { name: string; color: string };
  alt?: string;
};
export type HtmlPage = { root: HtmlPart; lang: string };

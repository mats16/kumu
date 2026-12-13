import type { VirtualFS } from "@kumu/core/fs";
import type { Composer } from "./composer.ts";

export type ElementOptions = {
  /** composer 展開後の部品がコードや画像の参照を解決する前に呼ぶ。 */
  onReference?: (kind: "code" | "image", base: string | null, src: string) => void;
  /** ワークスペースのテーマの探索フォルダ（先頭優先、組み込みより勝つ。fs.cwd() 基準） */
  themeDirs?: string[];
  /** asset("gcp/bigquery.png") を探すフォルダ（先にあるものが勝つ） */
  assetsDirs?: string[];
  /** インラインのテーマ（themeName・themeFile と同時に渡せない） */
  theme?: Record<string, unknown>;
  /** テーマ名（theme・themeFile と同時に渡せない） */
  themeName?: string;
  /** テーマファイルのパス（theme・themeName と同時に渡せない） */
  themeFile?: string;
  /** パス → 中身。原稿の JSON・手元の画像・テーマ（とその画像）・asset を、ホストのファイルより先にここから読む（ブラウザーではここだけ） */
  files?: Record<string, string | Uint8Array>;
  /** 組み方（composer）。組み込みの名前か defineComposer で作ったもの。書かなければ default（skills/kumu-slides-composers/references/api.md） */
  composer?: string | Composer;
  /** 読むファイルシステム */
  fs?: VirtualFS;
};

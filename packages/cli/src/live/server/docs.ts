import { readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { Hono } from "hono";
import { canonicalFile } from "@kumu/core/fs-node";
import { formatOrigin } from "@kumu/core/origin";
import type { SceneDeck } from "@kumu/core/scene";
import { validateDocument } from "@kumu/docs-core/schema";
import { ConflictError, sha256, type SourceInputs } from "../../source-file.ts";
import { liveError } from "./app.ts";
import { chatApi } from "./chat.ts";
import type { PreviewContext } from "./preview.ts";

export function docsLive(file: string, lintFlags: string[]) {
  let current: { revision: string; inputs: SourceInputs; pages: string[][] } | undefined;

  function lintArgs(edited: string) {
    try {
      const manifest = realpathSync.native(file), path = canonicalFile(edited);
      if (path === manifest) return [file, ...lintFlags];
      // 同じターンで body を追加できるので、プレビューの再描画を待たずに読み直す。
      const { body } = validateDocument(JSON.parse(readFileSync(file, "utf8")), file);
      if (body.some(name => canonicalFile(resolve(dirname(manifest), name)) === path)) return [file, ...lintFlags];
    } catch { /* 文書をたどれないときも、編集した JSON 自体は点検する。 */ }
    return /\.json$/i.test(edited) ? [edited] : undefined;
  }

  return {
    built(scene: SceneDeck, inputs: SourceInputs) {
      // Markdown の位置はマニフェスト基準だが、Claude の作業場所は live の起動フォルダ。
      const base = dirname(realpathSync.native(file));
      const pages = scene.pages.map(({ nodes }) => {
        const sources = new Set<string>();
        for (const { origin } of nodes) if (origin?.file)
          sources.add(formatOrigin({ ...origin, file: resolve(base, origin.file) }));
        return [...sources];
      });
      const revision = sha256(JSON.stringify([[...inputs], pages]));
      current = { revision, inputs, pages };
      return revision;
    },
    routes(app: Hono, ctx: PreviewContext) {
      app.route("/api/docs", chatApi("kumu-docs", ctx, file, ({ page, revision }) => {
        if (!current || revision !== current.revision || current.inputs.changed())
          throw liveError("The document changed. Wait for the preview to refresh and try again.", "文書が変更されました。画面の更新を待って送り直してください", ConflictError);
        if (typeof page !== "number" || !Number.isInteger(page) || !current.pages[page - 1])
          throw liveError("Specify the current page number.", "表示中のページ番号を指定する");
        return { page, sources: current.pages[page - 1] };
      }, lintArgs));
    },
  };
}

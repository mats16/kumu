import { sceneImageRefs } from "@kumu/render/html";
import type { PreparedDeck } from "@kumu/slides-google/prepare-deck";
import { sha256 } from "../../source-file.ts";

export function localImages(scene: PreparedDeck["scene"]) {
  return [...sceneImageRefs(scene)].filter((ref) => !/^https?:\/\//.test(ref));
}

export function slideRevision(p: PreparedDeck) {
  const { fs, readFiles, layoutDefs, description, pageFiles, pageBases } = p.meta;
  const files = new Set(readFiles);
  if (layoutDefs.themeFile) files.add(layoutDefs.themeFile);
  const hashes = new Map([...files].map(file => [file, sha256(fs.readBytes(file))]));
  const sources = [...hashes].map(([file, hash]) => [file, fs.realpath(file), hash]);
  // 描画時に省いた画像も、読めるようになれば画面の版が変わる。
  const images = localImages(p.scene).map(file => {
    try {
      const hash = sha256(fs.readBytes(file));
      return [file, fs.realpath(file), hash];
    } catch { return [file, null]; }
  });
  // 同じ原稿でも独自 composer の結果が変わりうる。Google 向けの実行ごとの物理 ID は含めない。
  const revision = sha256(JSON.stringify([sources, images, p.scene, p.pages, p.theme, description, pageFiles, pageBases]));
  const pageSources = p.scene.pages.map(({ id }) => {
    const files = [pageFiles[id], pageBases[id]];
    return Object.fromEntries(files.filter((file): file is string => !!file && hashes.has(file)).map(file => [file, hashes.get(file)!]));
  });
  return { revision, pageSources };
}

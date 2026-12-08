// kumu new が上げる白紙の pptx（13.333 × 7.5 in）。Bun の file の import にして、bun build --compile の単体バイナリにも npm の JS にも入るようにする（描画の wasm は slides-render の assets.ts）。
import { fileURLToPath } from "node:url";
import blankPptx from "../assets/blank.pptx" with { type: "file" };

// file の import の値はパス。Node 向けにまとめると、まとめた JS からの相対パス（./blank-….pptx）になるので、ここで解く
const path = (p: unknown): string => (/^\.\.?\//.test(p as string) ? fileURLToPath(new URL(p as string, import.meta.url)) : (p as string));
export const BLANK_PPTX = path(blankPptx);

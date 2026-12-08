// 描画が読む wasm（resvg・WebP）。Bun の file の import にして、bun build --compile の単体バイナリにも npm の JS にも入るようにする。
// どれも、そのファイルを読めるパスになる（単体バイナリでは /$bunfs/ の中）。
import { fileURLToPath } from "node:url";
import resvgWasm from "@resvg/resvg-wasm/index_bg.wasm" with { type: "file" };
import webpWasm from "@jsquash/webp/codec/enc/webp_enc_simd.wasm" with { type: "file" };
import webpDecWasm from "@jsquash/webp/codec/dec/webp_dec.wasm" with { type: "file" };

// file の import の値はパス。Node 向けにまとめると、まとめた JS からの相対パス（./resvg-….wasm）になるので、ここで解く
const path = (p: unknown): string => (/^\.\.?\//.test(p as string) ? fileURLToPath(new URL(p as string, import.meta.url)) : (p as string));
export const RESVG_WASM = path(resvgWasm);
export const WEBP_WASM = path(webpWasm);
export const WEBP_DEC_WASM = path(webpDecWasm);

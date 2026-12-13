// index.html の中で動く入口（html.ts がまとめて埋め込む）。埋め込んだ JSON（ViewerInput か CanvasInput）を読み、viewer で描く。
import type { ViewerInput, CanvasInput } from "@kumu/render/viewer-input";
import { mountCanvasViewer } from "./canvas/canvas-viewer.ts";
import { mountViewer } from "./slides/slide-viewer.ts";

const data = JSON.parse(document.getElementById("kumu-data")!.textContent!) as ViewerInput | CanvasInput;
const root = document.getElementById("kumu-root")!;
// スライドの書体は html.ts が @font-face で埋め込む（file:// でもネットなしで開く）。Canvas はビューアーが Google Fonts から読む
if ("canvas" in data) mountCanvasViewer(root, data);
else mountViewer(root, data);

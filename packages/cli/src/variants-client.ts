// kumu variants が出力する単一比較 HTML のクライアント入口（サーバ不要・file:// とチャット HTML プレビューで完結）。
import { mountCompareUI, type CompareData } from "./compare-ui.ts";

const data = JSON.parse(document.getElementById("kumu-compare-data")!.textContent!) as CompareData;
mountCompareUI(document.getElementById("kumu-root")!, data, { mode: "grid" });

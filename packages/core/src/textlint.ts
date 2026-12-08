// スライドとドキュメントで同じ表記の決まり。
// kumu の lint.ts と kumu-docs の lint.ts が読む。言い回し（yomiyasu）・出典の表・記録は ai-desktools に残す（docs/lint.md）。
import { JA } from "./brand.ts";
import { codePoints, strip } from "./py.ts";

export const URL = /https?:\/\/\S+/gu;

export type TextRule = { id: string; label: string; hard: boolean; rx: RegExp };
/** 表記の決まり。hard は要修正。id は決まりの ID の名前の部分、label は指摘の短い名前 */
export const TEXT_RULES: TextRule[] = [
  { id: "emoji", label: "絵文字", hard: true, rx: /[\u{1F300}-\u{1FAFF}☀-⛿✅✨❌⭐\u{FE0F}]/u },
  { id: "long-dash", label: "長いダッシュ", hard: true, rx: /[—―](?!$)|(?<!^)[—―]/u }, // 「—」だけのセル（該当なし）は数えない
  { id: "leftover", label: "置き換え忘れ", hard: true, rx: /TODO|FIXME|XXX|lorem|ipsum|〇〇|○○|ここに.{0,6}(入|書)|\[insert/iu },
  { id: "stub-page", label: "差し替えの仮ページ", hard: true, rx: /差し替え：/u },
  { id: "empty-phrase", label: "空疎な言い回し", hard: false, rx: /(を|の)(実現|加速|最適化|効率化|高度化|強化|推進|促進|変革|最大化)(する|します|。|$)|革新的|次世代の|シームレス|ゲームチェンジ|新たな価値|可能性を広げ|解き放|圧倒的|劇的に|飛躍的/u },
  { id: "hype", label: "あおり", hard: false, rx: /乗り遅れ|取り残さ|このままでは|待ったなし|手遅れ/u },
  { id: "caps-label", label: "英語の大文字ラベル", hard: false, rx: /^(?![0-9A-F]{6}$)[A-Z][A-Z0-9 &/\-]{3,}$/u }, // 6 桁の色の値は数えない
  { id: "ja-latin-space", label: "和欧間のスペース抜け", hard: false, rx: new RegExp(`[${JA}][A-Za-z0-9]|[A-Za-z0-9][${JA}]`, "u") },
  { id: "punct-space", label: "約物の前後のスペース", hard: false, rx: / [、。，．）」』]|[（「『] /u },
  { id: "tbd", label: "要確認・TBD", hard: false, rx: /要確認|TBD/u },
  { id: "confidential", label: "社外秘の表示", hard: false, rx: /Internal Only|Internal Use|Confidential|社外秘|社内限り/iu },
];

// \b・\d は Unicode の語と数字で見る（和文の前後に境目はない）
/** Unicode の語の字（\w） */
export const W_CHAR = "[\\p{L}\\p{N}_]";
/** 統計らしい数字（「2 時間」「3 社」は数えない） */
export const NUM = new RegExp(`\\p{Nd}[\\p{Nd},.]*\\s?(%|％|倍|億|万|兆|円|ドル|USD|ms|TB|GB|PB|K(?!${W_CHAR})|M(?!${W_CHAR}))|[$＄]\\s?\\p{Nd}`, "u");
/** 人の読むページでないリンク（RSS・Atom のフィード。deck-lint-029） */
export const FEED = /\.(rss|atom)(?=[?#]|$)|\/(rss|atom|feeds?)(\.xml)?(?=[/?#]|$)|[?&](feed|format)=(rss|atom)/iu;
/** 見出しが「ください・します」で終わる */
export const POLITE_END = /(ください|します|しましょう)$/u;

/** 当たった所の前後 12 字（URL を除いた文で、コードポイントで数える）。戻り: [規則, 「抜き出し」] */
export function scan<K>(text: string, rules: [K, RegExp][]): [K, string][] {
  const t = strip(text.replace(URL, ""));
  const out: [K, string][] = [];
  for (const [k, rx] of rules) {
    const m = rx.exec(t);
    if (!m) continue;
    const a = codePoints(t.slice(0, m.index)).length, z = a + codePoints(m[0]).length;
    out.push([k, `「${strip(codePoints(t).slice(Math.max(0, a - 12), z + 12).join(""))}」`]);
  }
  return out;
}

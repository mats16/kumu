// スライドとドキュメントで同じ表記の決まり。
// kumu の lint.ts と kumu-docs の lint.ts が読む。言い回し（yomiyasu）・出典の表・記録は ai-desktools に残す（docs/lint.md）。
import { JA } from "./brand.ts";
import { codePoints, strip } from "./py.ts";

export const URL = /https?:\/\/\S+/gu;

export type TextRule = { id: string; label: string; hard: boolean; rx: RegExp };
/** 表記の決まり。hard は要修正。id は決まりの ID の名前の部分、label は指摘の短い名前 */
export const TEXT_RULES: TextRule[] = [
  { id: "emoji", label: "Emoji", hard: true, rx: /[\u{1F300}-\u{1FAFF}☀-⛿✅✨❌⭐\u{FE0F}]/u },
  { id: "long-dash", label: "Long dash", hard: true, rx: /[—―](?!$)|(?<!^)[—―]/u }, // 「—」だけのセル（該当なし）は数えない
  { id: "leftover", label: "Unreplaced placeholder", hard: true, rx: /TODO|FIXME|XXX|lorem|ipsum|〇〇|○○|ここに.{0,6}(入|書)|\[insert/iu },
  { id: "stub-page", label: "Placeholder page", hard: true, rx: /差し替え：/u },
  { id: "empty-phrase", label: "Vague phrasing", hard: false, rx: /(を|の)(実現|加速|最適化|効率化|高度化|強化|推進|促進|変革|最大化)(する|します|。|$)|革新的|次世代の|シームレス|ゲームチェンジ|新たな価値|可能性を広げ|解き放|圧倒的|劇的に|飛躍的/u },
  { id: "hype", label: "Alarmist language", hard: false, rx: /乗り遅れ|取り残さ|このままでは|待ったなし|手遅れ/u },
  { id: "caps-label", label: "All-caps English label", hard: false, rx: /^(?![0-9A-F]{6}$)[A-Z][A-Z0-9 &/\-]{3,}$/u }, // 6 桁の色の値は数えない
  { id: "ja-latin-space", label: "Missing space between Japanese and Latin text", hard: false, rx: new RegExp(`[${JA}][A-Za-z0-9]|[A-Za-z0-9][${JA}]`, "u") },
  { id: "punct-space", label: "Spacing around punctuation", hard: false, rx: / [、。，．）」』・]|[（「『・] /u },
  { id: "tbd", label: "Unresolved item or TBD", hard: false, rx: /要確認|TBD/u },
  { id: "confidential", label: "Confidentiality notice", hard: false, rx: /Internal Only|Internal Use|Confidential|社外秘|社内限り/iu },
];

// \b・\d は Unicode の語と数字で見る（和文の前後に境目はない）
/** Unicode の語の字（\w） */
export const W_CHAR = "[\\p{L}\\p{N}_]";
const NUM_VALUE = "\\p{Nd}(?:\\p{Nd}|[,.](?=\\p{Nd}))*";
const NUM_SIGN = "[+＋\\-－−]?";
const NUM_CURRENCY = "(?:円|ドル|USD)";
const NUM_MAGNITUDE = `(?:億|万|兆|[KMBT](?!${W_CHAR}))`;
const NUM_UNIT = `(?:%|％|倍|(?:億|万|兆)(?:\\s?${NUM_CURRENCY})?|${NUM_CURRENCY}|ms|TB|GB|PB|[KM](?:\\s?${NUM_CURRENCY}|(?!${W_CHAR})))`;
/** 統計らしい数字（「2 時間」「3 社」は数えない）。符号・通貨単位を保ち、文末の約物を除く。 */
export const NUM = new RegExp(`(?<![A-Za-z0-9_])${NUM_SIGN}${NUM_VALUE}\\s?${NUM_UNIT}|(?:${NUM_SIGN}[$＄]\\s?|[$＄]\\s?${NUM_SIGN})${NUM_VALUE}(?:\\s?${NUM_MAGNITUDE})?`, "u");
/** 統計らしい数字をすべて取り出す。 */
export const NUM_ALL = new RegExp(NUM.source, "gu");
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
    out.push([k, `"${strip(codePoints(t).slice(Math.max(0, a - 12), z + 12).join(""))}"`]);
  }
  return out;
}

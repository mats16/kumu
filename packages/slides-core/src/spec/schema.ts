// JSON のページの形（slides/v1）: 部品・ページ・デッキ・テーマのキーと自己説明的な型名、検証（specCheck）、JSON Schema（specSchema）、早見表（specBrief）。
import { referencesType, factsType, sourceType, referenceIds, checkReferenceSelection, type Reference, type Fact, type SourceRef } from "@kumu/core/references";
import { suppressType, validateSuppressions, type Suppression } from "@kumu/core/suppress";
import { SLIDES_RULES } from "../lint-rules.ts";
import { KumuError } from "@kumu/core/errors";
import { childOrigin, getOrigin, type SourceOrigin } from "@kumu/core/origin";
import { nearKey as coreNearKey, s, validateObject, type Infer, type SchemaType } from "@kumu/core/schema";
import { ALIGN, ALIGN_KEYS, API_VERSION, B_SERIES, B_VMAX, COLOR_VALUE, BOX_SHAPES, FIXED, GANTT_STATUS, NAMED, NUM_KEYS, NUM_SHAPES, RECT_SHAPES, ROLE, SHAPE_KEYS as DECK_SHAPE_KEYS, TABLE_BORDERS, TONES, VALIGN_KEYS } from "../consts.ts";
import { ROLE_COLOR_NAMES, ROLE_COLORS, type RoleColor } from "../consts.ts";

/** キーの型: SPEC_TYPE の自己説明的な型名か、選ぶ値の並び。 */
export type FieldType = string | readonly string[];
export type FieldMap = Record<string, FieldType>;
/** (要るキー, 書けるキー) */
export type Schema = readonly [FieldMap, FieldMap];
export type Obj = Record<string, any>;

const SHAPE_KEYS = [...DECK_SHAPE_KEYS, "pill"] as const, NUM_SHAPE_KEYS = NUM_SHAPES, GANTT_KEYS = Object.keys(GANTT_STATUS);
export const has = (o: object, k: unknown): boolean => typeof k === "string" && Object.hasOwn(o, k);
export const isDict = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);

export const _GEO: FieldMap = { id: "string", w: "width", h: "positiveNumber", x: "nonNegativeNumber", y: "nonNegativeNumber" };
// 型は composer の BuiltinElementJson がキーと型を読むため、値のままの形で持つ。
const EL = {
  text: [{ text: "markup" }, { fontSize: "positiveNumber", color: "color", bold: "boolean", align: ALIGN_KEYS, mono: "boolean", padding: "nonNegativeNumber", lineSpacing: "positiveNumber", paragraphSpacing: "nonNegativeNumber", backgroundColor: "color", borderColor: "color", dash: "boolean", borderWidth: "positiveNumber", shape: SHAPE_KEYS, valign: VALIGN_KEYS }],
  tag: [{ text: "markup" }, { fontSize: "positiveNumber", color: "color", bold: "boolean", align: ALIGN_KEYS, mono: "boolean", padding: "nonNegativeNumber", backgroundColor: "color", shape: BOX_SHAPES }],
  card: [{}, { title: "string", text: "markup", items: "cardItems", backgroundColor: "color", borderColor: "color", itemPitch: "positiveNumber", fontSize: "positiveNumber", titleFontSize: "positiveNumber", icon: "string", num: "stringOrInteger", image: "string", numShape: NUM_SHAPE_KEYS, align: ["left", "center"] as const, valign: ["top", "middle"] as const, shape: BOX_SHAPES, accentBar: "accentBar", badge: "elementBadge" }],
  stat: [{ value: "stringOrNumber" }, { unit: "string", caption: "string", subtitle: "string", fontSize: "positiveNumber", color: "color", backgroundColor: "color", borderColor: "color", align: ["left", "center"] as const, shape: RECT_SHAPES }],
  code: [{}, { code: "string", src: "string", json: "json", lines: "lineSpan", highlightLines: "positiveIntegers", fontSize: "positiveNumber", title: "string", shape: RECT_SHAPES }],
  table: [{ rows: "tableRows" }, { columnRatios: "positiveNumbers", headerRows: "nonNegativeInteger", headerColumn: "boolean", zebra: "boolean", columnAlign: "columnAligns", valign: VALIGN_KEYS, borders: TABLE_BORDERS, monoColumns: "positiveIntegers", fontSize: "positiveNumber", rowHeight: "rowHeight", backgroundColors: "tableFills" }],
  image: [{ src: "string" }, { alt: "string", fit: ["contain", "cover"] as const, borderColor: "color", badge: "elementBadge" }],
  icon: [{ icon: "string" }, { size: "positiveNumber", color: "color" }],
  num: [{ num: "stringOrInteger" }, { size: NUM_KEYS, backgroundColor: "color", shape: NUM_SHAPE_KEYS }],
  list: [{ items: "listItems" }, { icon: "string", start: "positiveInteger", digits: "positiveInteger", size: NUM_KEYS, shape: NUM_SHAPE_KEYS, gap: "nonNegativeNumber", markColor: "color" }],
  box: [{}, { backgroundColor: "color", borderColor: "color", dash: "boolean", borderWidth: "positiveNumber", shape: SHAPE_KEYS }],
  arrow: [{ from: "point", to: "point" }, { color: "color", arrowhead: "boolean", dash: "boolean", lineWidth: "positiveNumber", route: ["straight", "bent"] as const, label: "markup", labelSide: ["top", "bottom", "left", "right"] as const, offset: "number", num: "positiveInteger", depth: "positiveNumber" }],
  gantt: [{ periods: "periods", rows: "ganttRows" }, { today: "positiveNumber", shape: RECT_SHAPES }],
  bars: [{ items: "barItems" }, { unit: "string", caption: "string", max: "positiveNumber", ticks: "boolean", horizontal: "boolean", lineChart: "barLineChart", threshold: "barThreshold", series: "barSeries", stacked: "boolean" }],
  row: [{ items: "nonEmptyElements" }, { gap: "nonNegativeNumber", itemRatios: "positiveNumbers", arrows: "boolean", valign: ["top", "middle"] as const }],
  stack: [{ items: "nonEmptyElements" }, { gap: "nonNegativeNumber" }],
  grid: [{ items: "nonEmptyElements", columns: "positiveInteger" }, { gap: "nonNegativeNumber" }],
  frame: [{ items: "nonEmptyElements", h: "positiveNumber" }, {}],
  flow: [{ nodes: "flowNodes", edges: "flowEdges" }, {}],
} as const satisfies Record<string, Schema>;
export type SpecEl = typeof EL;
export const SPEC_EL: Record<string, Schema> = EL;
// 入れ子の形も、composer.ts の型がキーと型を読むため、値のままの形で持つ。
export const LIST_ITEM = [{}, { text: "markup", title: "string", icon: "string", num: "stringOrInteger", image: "string" }] as const satisfies Schema;
export const TABLE_CELL = [{ text: "markup" }, { colspan: "positiveInteger", rowspan: "positiveInteger", backgroundColor: "color", color: "color", align: ALIGN_KEYS, valign: VALIGN_KEYS }] as const satisfies Schema;
export const GANTT_ROW = [{ name: "string" }, { bars: "ganttBars", marks: "ganttMarks", note: "string" }] as const satisfies Schema;
export const GANTT_BAR = [{ from: "positiveInteger", to: "positiveInteger" }, { text: "string", status: GANTT_KEYS }] as const satisfies Schema;
export const GANTT_MARK = [{ at: "positiveNumber", text: "string" }, {}] as const satisfies Schema;
const pick = <T extends FieldMap, const K extends readonly (keyof T & string)[]>(o: T, ks: K): Pick<T, K[number]> => Object.fromEntries(ks.map((k) => [k, o[k]])) as Pick<T, K[number]>;
/** flow のノード（tag のキーと id）と矢印（arrow のキーのうち、線の見た目と札・番号。経路は flow が決める） */
export const FLOW_NODE = [{ id: "string", ...EL.tag[0] }, EL.tag[1]] as const satisfies Schema;
export const FLOW_EDGE = [{ from: "string", to: "string" }, pick(EL.arrow[1], ["color", "arrowhead", "dash", "lineWidth", "label", "labelSide", "num"])] as const satisfies Schema;
export const CARD_ITEM = [{ title: "string", text: "markup" }, {}] as const satisfies Schema;
export const BARS_ITEM = [{ name: "string" }, { value: "nonNegativeNumber", values: "barValues", highlight: "boolean", tentative: "barTentative" }] as const satisfies Schema;
export const BARS_LINE = [{ values: "barLineValues" }, { unit: "string", caption: "string" }] as const satisfies Schema;
/** ページの右上の札。文字の色は地の色から決まる */
export const BADGE = [{ text: "string" }, { backgroundColor: "color" }] as const satisfies Schema;
export const ELEMENT_BADGE = [{ text: "string" }, { backgroundColor: "color" }] as const satisfies Schema;
export const BARS_THRESHOLD = [{ value: "nonNegativeNumber" }, { label: "string" }] as const satisfies Schema;
export const DECK_THEME_KEYS = ["theme", "theme_name", "theme_file"] as const;
export const SPEC_DECK: Schema = [{ name: "string", pages: "pageFiles" }, { theme: "inlineTheme", theme_name: "string", theme_file: "string", authorNotes: "strings", suppress: "suppress", references: "references", facts: "facts", references_file: "referenceFile", external: "boolean" }];
export const SPEC_THEME: Schema = [{}, { description: "string", font: "string", mono: "string", copyright: "string", company: "string", cornerRadius: "nonNegativeNumber", colors: "themeColors", footer: "themeFooter", badgeSlot: "themeSlot", pageLayouts: "themePageLayouts", cover: "themeVariants", divider: "themeVariants" }];
const BADGE_PLACEMENTS = ["slot", "corner"] as const;
export const SPEC_PAGE: Record<string, Schema> = {
  page: [{ title: "string" }, { lead: "string", kicker: "kicker", badges: "badges", badgePlacement: BADGE_PLACEMENTS, body: "elements", takeaway: "takeaway", source: "source", factIds: "referenceIds", speakerNotes: "string", authorNotes: "strings", suppress: "suppress", pageLayout: "string", areas: "areas", background: "background" }],
  cover: [{ title: "string", kicker: "string" }, { badges: "badges", badgePlacement: BADGE_PLACEMENTS, subtitle: "string", speaker: "string", variant: "positiveInteger", speakerNotes: "string", authorNotes: "strings", suppress: "suppress", areas: "areas", background: "background" }],
  divider: [{ num: "string", title: "string" }, { badges: "badges", badgePlacement: BADGE_PLACEMENTS, subtitle: "string", variant: "positiveInteger", speakerNotes: "string", authorNotes: "strings", suppress: "suppress", areas: "areas", background: "background" }],
  spotlight: [{ base: "pageFile", focus: "elementIds" }, { separate: "boolean", margin: "nonNegativeNumber", text: "markup", fontSize: "positiveNumber", speakerNotes: "string", authorNotes: "strings", suppress: "suppress" }],
  blank: [{}, { backgroundColor: "color", badges: "badges", badgePlacement: BADGE_PLACEMENTS, footer: "boolean", body: "elements", source: "source", factIds: "referenceIds", speakerNotes: "string", authorNotes: "strings", suppress: "suppress", pageLayout: "string", areas: "areas", background: "background" }],
};

export const SPEC_UNIT: Record<string, string> = {
  "deck.theme": "インラインのテーマ定義（theme_name・theme_file と同時に書けない）",
  "deck.references": "出典 ID → 定義（references_file と同時に書けない）",
  "deck.facts": "事実 ID → claim・根拠・確認状態（references_file と同時に書けない）",
  "deck.references_file": "references/v1 の台帳のパス（deck.json 基準。references・facts と同時に書けない）",
  "deck.external": "true は社外向け資料。可視出典は external: true のものだけ（既定 false）",
  factIds: "このページの事実 ID（導出元も点検する。可視出典は自動で増やさない）",
  "deck.theme_name": "テーマ名（theme・theme_file と同時に書けない。3 つとも省略時 navy）",
  "deck.theme_file": "deck.json からのテーマファイルのパス（theme・theme_name と同時に書けない）",
  w: "幅（in）", h: "高さ（in）", x: "frame の左上からの位置（in。frame の中だけ）",
  cornerRadius: "角丸（shape: round-rectangle と、塗りの箱の既定）の半径（in。既定 0.05。pill には効かない）",
  y: "frame の左上からの位置（in。frame の中だけ）", fontSize: "文字の大きさ（pt）", "icon.size": "アイコンの大きさ（in）",
  "num.size": "xsmall は矢印の上の番号とその凡例、small は図の中の印、medium はカードと手順（既定）、large は大きな段",
  base: "元にするページのファイル（このファイルからのパス。表紙・扉・blank も書ける）。そのページをそのまま組み、focus の部品のほかを半透明の黒で覆う。元のページを直せば、このページも変わる",
  focus: "強調する部品の id（base のページの部品に書いた id。flow のノードの id も書ける）。2 つ以上書けば、全部を囲む 1 つの四角で抜く",
  margin: "穴の、部品からの余白（in。既定 0.3）",
  "spotlight.text": "覆いの上に書く文字（記法が書ける。太字、濃い地の文字の色）。穴から 0.5 in 下に、穴の左右の中央にそろえて置く。文字の中ほどが覆いの下の文字（カード・塗りの箱は中の字の帯）に、字の高さの 1/3 より深くかぶれば、その下へずらす。穴から 2 in を越えるかページに入らなければ、穴の上に置く。枠は穴の左右の中央を中心に、本文に収まるいちばん広い幅（穴が端に寄って 4 in と穴の幅より狭くなるなら、その幅で本文の内へ寄せる）",
  "spotlight.fontSize": "text の文字の大きさ（pt。既定 24）",
  separate: "true で focus の部品を 1 つずつ別の四角で抜く（離れた部品を、間を覆って見せる）。間が 0.3 in より狭くなる四角どうしは、囲む 1 つの四角にまとめる。既定は全部を囲む 1 つの四角",
  variant: "表紙・扉のパターンの番号（テーマの cover・divider の並びの順。書いていなければ 1 だけ）",
  pageLayout: "版面の名前（組み込みの page・image-left・image-right か、テーマの pageLayouts に書いた名前。既定は page）",
  speaker: "話す人（表紙の版面の speaker の位置）",
  fit: "画像の収め方。contain（既定。全体を見せる）か cover（枠を埋めて、はみ出しを中央で切る）",
  background: "ページ全面に敷く背景の画像。文字は画像の上に載る", gap: "部品の間（in）", id: "矢印の from・to で指す名前",
  borderColor: "枠の線の色", borderWidth: "枠の線の太さ（pt）", "arrow.lineWidth": "線の太さ（pt）", arrowhead: "矢じり（既定 true）",
  "stat.caption": "何の数か（数字の下の 1 行）", "bitem.value": "数（1 系列のとき）", "bitem.values": "系列ごとの数（series の順に、系列の数だけ）",
  "bitem.highlight": "この棒を強調する（ほかの棒は灰色になる。series とは書けない）",
  "bitem.tentative": "確定していない数（点線で描く）。series を書いたら、系列の番号の並びでその系列だけを指せる",
  subtitle: "副題（見出しの下の 1 行）", "stat.subtitle": "補足（caption の下の小さな文字）",
  takeaway: 'ページの下の濃い帯に書く結論（"文字" か {"text": 結論, "subtitle": 補足, "shape": "rectangle"・"round-rectangle"}）',
  backgroundColor: "地の色（文字の色は地の色から決まるので、color とは一緒に書けない）",
  badges: "ページの右上（テーマの badgeSlot、または badgePlacement: corner で右上角）に右寄せで、左から並べる札（GA・Beta・Confidential など、ページの性質）。大きさは決まっている（10pt の太字）。本文の中の札は tag",
  badgePlacement: "札の置き場所。slot（既定。テーマの badgeSlot、角丸・高さ 0.26 in）か corner（ページの右上角、四角・高さ 0.34 in）",
  "page.kicker": '見出しの上の小さな見出し（"文字" か {"text": …, "num": …, "placement": "title"・"corner"}。corner は左上の角のタブ）',
  badge: "card・image に追従する札（文字列か {text, backgroundColor?}）。1 つまで。位置・輪郭・文字色・大きさは自動で決まる",
  "elementBadge.text": "部品の札の文字（空でない、記法なしの 1 行）",
  "elementBadge.backgroundColor": "部品の札の地の色。省略時は親の枠線色。同じ地色なら淡い地・濃い地に合わせて自動で変える（ページの badges は省略時に枠線だけ）",
  "badge.text": "札の文字（記法なしの 1 行）",
  "badge.backgroundColor": "札の地の色（文字の色は地の色から決まる）。書かなければ枠線だけの札",
  badgeSlot: "ページの右上の札の置き場所（in）。札は右端にそろえて並べる。既定は本文のページのキッカーの行の右端（9.73・0.4・3.0）",
  "blank.backgroundColor": "ページの地の色", "blank.footer": "false でフッターとページ番号を外す",
  periods: "列の名前（月・週）。左から 1 列目", "grid.columns": "列の数", "icon.icon": "Iconify の名前（tabler:cloud）", "num.num": "丸の中の番号",
  lineSpacing: "行間（%。100 で 1 行の高さ）",
  authorNotes: "スライドにもノートにも組まない注記（スライドから外した事実・断り書き・そのページで言いたいこと）。書き換えてもページを作り直さない",
  suppress: "理由付きで lint の warn を抑制する（error の規則は抑制できない）。書き換えてもページを作り直さない",
  paragraphSpacing: "段落の間（pt。文字の大きさと同じ単位）", padding: "箱の端と文字の間（in）",
  itemPitch: "items の項目の上端から次の項目の上端まで（in）。items と使い、説明に記法を書かず、淡い地（CARD・PANEL）のカードだけ。部品の間の gap とは別",
  route: 'bent は折れ線（両端を id でつないだとき）。id の両端が箱なら、線は箱につながる。出る辺・入る辺を決めるときは、route を書かずに from・to を "<id>.<辺>" にする',
  today: "今日の縦線の位置（1 が 1 列目の左端、1.5 が 1 列目の中ほど）",
  labelSide: "札の置き場所。横の線は top（既定）か bottom、縦の線は right（既定）か left",
  "arrow.num": "線の上の番号（1〜99）。線の色の小さな丸（num の xsmall）で、ほかの線がかからない点（まず札を置く区間の、矢じりを除いた真ん中）に置く。説明は図の下の list に同じ番号で書く",
  depth: "U 字の矢印（両端が同じ向きの辺）の深さ in。両端の辺の外側にあるほうから底の線まで。書かなければ、ほかの部品・線・札をよける深さに決まる",
  offset: "線を箱の中央からずらす in。横の線は下が正、縦の線は右が正。ずらした線は箱につながない（同じ 2 つの箱の間に 2 本引くとき）",
  "bars.unit": "数のあとに付ける単位", "stat.unit": "単位（数字の半分の大きさ）",
  horizontal: "横の棒（名前が長い・順位）。既定は縦の棒（時の流れ）",
  "bars.caption": "何の数か（棒の上の中央の 1 行。見出しやリードで言えていれば書かない）",
  ticks: "目盛りを出す（軸の線と灰色の数。横の棒は下、縦の棒は左。間隔は部品が決める。max を書かなければ、いちばん大きい数に届くきりのよい数が上限になる。max はきりのよい数にすると、最後の目盛りが max になる）。棒の端の数字で足りるなら書かない",
  "bars.max": "目盛りの上限（割合の 100、満点。書かなければ、いちばん大きい数が棒の段いっぱい）",
  series: "系列の名前（2〜4 個。items の数を系列ごとの並びにする）。上に凡例の行を置き、unit は数ごとに付けず凡例の行の右に 1 回だけ書く。色は部品が決める。highlight・lineChart・horizontal とは書けない",
  stacked: "積み上げる（series と書く）。合計を棒の上に、段の数を段の中に書く。既定は束ねて並べる",
  "bars.lineChart": "折れ線（縦の棒だけ）。棒と別の目盛りで、棒の上の段に引く（率・累計など単位の違う数）。threshold と一緒に書ける",
  "bars.threshold": "目標・上限などの直線（いつも棒と同じ目盛り。ACCENT の点線）。折れ線の目盛りの線は引けない",
  values: "棒ごとの数（items の順）",
  "code.highlightLines": "強調の色の太字にする行（1 から。lines を書いたら、見せる行の 1 行目から数える）",
  "code.title": "ターミナルの窓の帯の文字。書くと上に信号の丸と帯を置き、「$ 」で始まる行をコマンドとして ON_INVERSE の太字に、ほかの行を出力として灰色にする",
  "table.headerRows": "見出しの行の数（0 以上の整数。0 はなし、既定 1）",
  "table.headerColumn": "1 列目を見出しの列にする（既定 true）", monoColumns: "等幅の書体にする列（1 から）",
  "table.rowHeight": "行の高さの最小（in）。行ごとに並べてもよい", "table.valign": "セルの上下の寄せ（既定は middle）",
  borders: "罫線。rows は横の罫線だけ（既定）、grid は縦横と外枠（結合したセルの区切りを見せるとき）、none はなし",
  colspan: "右へ結合する列の数（覆う位置にはセルを書かない。HTML と同じ）",
  rowspan: "下へ結合する行の数（下の行の、覆う位置にはセルを書かない）",
  "cell.backgroundColor": "そのセルの地の色（文字の色は地から決まる。濃い色なら ON_INVERSE）。行か列の全部は表の backgroundColors",
  "cell.color": "文字の色。地の色のあるセル（セルの backgroundColor、表の backgroundColors、見出しの行）には書けない",
  "cell.align": "そのセルの横の寄せ（書かなければ columnAlign）", "cell.valign": "そのセルの上下の寄せ（書かなければ表の valign）",
  "list.icon": "全部の項目の印（Iconify の名前）。書かなければ番号",
  start: "最初の番号（既定 1。印を書いた項目も 1 つと数える）",
  "card.shape": "カードの輪郭（既定は round-rectangle。帯を書けば rectangle）。pill は短い辺の半分の丸み",
  "card.numShape": "番号（num）の形", "text.shape": "pill は短い辺の半分の丸み",
  "tag.shape": "既定は round-rectangle。pill は短い辺の半分の丸み", "box.shape": "pill は短い辺の半分の丸み",
  "stat.shape": "箱の輪郭（既定は round-rectangle）", "code.shape": "コードの箱の輪郭（既定は round-rectangle）",
  "gantt.shape": "ガントのバーの輪郭（既定は round-rectangle）",
  accentBar: "カードの内側の装飾帯。side は left・top、color は色の役割。四角のカードにだけ描く",
  columnRatios: "列の幅の比率（w は表全体の幅 in）", itemRatios: "項目の幅の比率（w は行全体の幅 in）",
  columnAlign: "列ごとの文字の横の寄せ", "card.fontSize": "本文の大きさ（pt。既定 11）",
  "card.titleFontSize": "見出しの大きさ（pt。既定は fontSize と同じ大きさの太字）",
  "list.size": "印の大きさ（num と同じ。既定は medium）",
  "list.markColor": "印の色。番号なら丸の色（既定は ACCENT。番号の数字の色は丸の色から決まる。図の矢印の番号の凡例は、線の色にそろえる）、アイコンならアイコンの色（既定は本文の色）",
  "list.gap": "項目の間（in。既定 0.16）", "item.text": "本文（見出しがあれば灰色の補足）",
  "item.title": "見出し（太字。本文と同じ大きさ）", "item.icon": "その項目の印（Iconify の名前）",
  "item.num": "その項目の番号", "item.image": "その項目の印の画像（ロゴなど。image の src と同じ書き方）",
  "flow.nodes": "箱（tag）。座標は書かず、edges の向きから左から右へ段に分けて置く（段の中は書いた順に上から）。幅は本文の幅を段の数で分け、文字の 1 行（<br> で分けた行）が 1 段の幅に収まらなければ止まる",
  "flow.edges": "ノードをつなぐ矢印。経路は flow が決める（隣の段はまっすぐか折れ線、戻る矢印と段を飛ばす矢印は、同じ段のノードをよけて外を回る）",
  "node.id": "edges の from・to と、flow の外の arrow で指す名前（ページの中の id と重ねない）",
  "edge.from": '出るノードの id。"<id>.<辺>" で出る辺を選べる（to にも辺を書く。辺は top・bottom・left・right）',
  "edge.to": '入るノードの id（from に辺を書いたら、こちらにも "<id>.<辺>" で書く）',
  "code.code": "見せるコード（記法なしでそのまま見せる。code・src・json のどれか 1 つ）",
  "code.src": "見せるコードのファイル（そのページの JSON のフォルダから。UTF-8。code・src・json のどれか 1 つ）",
  "code.json": "JSON の値を 2 字下げで見せる（ページの JSON の見本をエスケープなしで書く。code・src・json のどれか 1 つ）",
  "code.lines": "src のファイルから見せる行（書かなければ全部）",
};

const _num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const _int = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
const _strs = (v: unknown, n: number | null = null): boolean => Array.isArray(v) && v.every((y) => typeof y === "string") && (n === null || v.length === n);
/** ページの JSON の色。役割の名前だけ。 */
export const _color = (v: unknown): boolean => ROLE_COLOR_NAMES.includes(v as string);
const _pos = (v: unknown): boolean => _num(v) && v > 0;
const list = (v: unknown): v is any[] => Array.isArray(v);
const HEX6 = /^[0-9A-Fa-f]{6}$/;
const THEME_COLOR_KEYS = [...Object.keys(ROLE), ...Object.keys(FIXED), ...Object.keys(NAMED)];

// JSON Schema の部品（型の jsonSchema が組み合わせる）
const MD = "記法: **太字** <mark>強調</mark>（地に合う強調色＋太字、背景塗りなし） {32:文字}（32pt） [名前](URL) [名前](#p12) <br>（段落の中の改行）。太字・強調・大きさの中に書式を入れられる（**{32:48}**）。"
  + "\\n で段落、どの段落も「- 」で始めると箇条書き。`コード` は ` を外して本文の書体のまま";
const J_COLOR: Obj = { enum: [...ROLE_COLOR_NAMES], description: "役割の名前。値はテーマのファイルが決める（6 桁は書けない）" };
const J_NUM = { type: "number" }, J_POS = { type: "number", exclusiveMinimum: 0 }, J_N0 = { type: "number", minimum: 0 };
const J_FILL_AT = { anyOf: [{ type: "integer", minimum: 1 }, { const: "all" }] };
const J_SPOT = { type: "object", properties: { x: J_N0, y: J_N0, w: J_POS }, additionalProperties: false };
const J_AREA = { type: "object", properties: { x: J_N0, y: J_N0, w: J_POS, h: J_POS, content: { type: "array", items: { $ref: "#/$defs/element" },
  description: "この領域の既定の中身（ロゴ・装飾の画像や図形）。ページが同じ名前の領域を書けば替わり、[] で消える。画像のパスはテーマのファイルから" } },
required: ["x", "y", "w", "h"], additionalProperties: false };
/** 型 v の JSON Schema（型の名前か、選ぶ値の並び） */
const js = (v: FieldType): Obj => (typeof v === "string" ? { ...TYPE_BY_NAME[v]!.jsonSchema!() } : { enum: [...v] });
/** 型 v の JSON Schema に、キーの説明 u を足す（型が説明を持つなら型の説明のまま） */
const described = (v: FieldType, u: string | undefined): Obj => ({ ...js(v), ...(u && !(typeof v === "string" && "description" in TYPE_BY_NAME[v]!.jsonSchema!()) ? { description: u } : {}) });
const jsSub = (schema: Schema, kind: string): Obj => ({ type: "object", required: Object.keys(schema[0]), additionalProperties: false,
  properties: Object.fromEntries(Object.entries({ ...schema[0], ...schema[1] }).map(([k, v]) => [k, described(v, specUnit(kind, k))])) });
const jsCell = (): Obj => ({ type: "object", required: Object.keys(TABLE_CELL[0]), additionalProperties: false,
  properties: Object.fromEntries(Object.entries({ ...TABLE_CELL[0], ...TABLE_CELL[1] }).map(([k, v]) => { const u = specUnit("cell", k); return [k, { ...js(v), ...(u ? { description: u } : {}) }]; })) });
const jsListItem = (): Obj => ({ type: "object", properties: Object.fromEntries(Object.entries(LIST_ITEM[1]).map(([k, v]) => { const u = specUnit("item", k); return [k, { ...js(v), ...(u ? { description: u } : {}) }]; })),
  anyOf: [{ required: ["text"] }, { required: ["title"] }], additionalProperties: false });
const jsGanttBars = (): Obj => ({ type: "array", items: { type: "object", properties: { from: { type: "integer", minimum: 1 }, to: { type: "integer", minimum: 1 },
  text: { type: "string", description: "9pt。1 行 5 字・2 行まで（改行は \\n）" },
  status: { enum: GANTT_KEYS, description: "plan（決まった予定。既定、INVERSE の地）・tbd（未定。点線の枠）・done（終わった。淡い灰色）・critical（遅らせられないもの。淡い強調の地に強調の文字）" } },
required: ["from", "to"], additionalProperties: false }, description: "何列目から何列目まで（1 から、両端を含む）。重なるバーは下の段に回る" });
const jsGanttMarks = (): Obj => ({ type: "array", items: { type: "object", properties: { at: J_POS, text: { type: "string", description: "11pt の 1 行（印の右。表の右端を越えるなら左）。記法なし" } },
  required: ["at", "text"], additionalProperties: false },
description: "節目（ACCENT の菱形と言葉）。at は today と同じ位置で、3 は 3 列目の左端、3.5 は 3 列目の中ほど。バーと重なれば下の段に回る" });

/** JSON に書く形の部品（{"type": …, …}）。色は役割の名前（ACCENT など）で書く */
export type ElementJson = { type: string; [key: string]: any };
/** 型の名前 → JSON に書く値の TS の型（SPEC_TYPE の各型が check で確かめる形。範囲と並びの長さ・組み合わせは check に任せる）。
 * SPEC_TYPE はこの名前をちょうど持つ（足りない名前・余る名前は tsc が止める） */
export interface SpecTypes {
  references: Record<string, Reference>; facts: Record<string, Fact>; source: string | SourceRef[]; referenceIds: string[]; referenceFile: string;
  suppress: Suppression[];
  inlineTheme: Record<string, unknown>;
  string: string; markup: string; color: RoleColor; boolean: boolean;
  nonNegativeNumber: number; number: number; positiveNumber: number; integer: number; positiveInteger: number; nonNegativeInteger: number;
  stringOrNumber: string | number; stringOrInteger: string | number; width: number | "fit"; rowHeight: number | number[];
  positiveNumbers: number[]; positiveIntegers: number[]; barValues: number[]; barLineValues: number[];
  strings: string[]; periods: string[]; barSeries: string[]; elementIds: string[]; pageFiles: string[]; pageFile: string;
  point: string | [number, number]; lineSpan: [number, number]; columnAligns: (typeof ALIGN_KEYS)[number][];
  tableFills: [number | "all", number | "all", RoleColor][]; accentBar: { side: "left" | "top"; color: RoleColor }; barTentative: boolean | number[];
  cardItems: Fields<typeof CARD_ITEM>[]; listItems: (string | Fields<typeof LIST_ITEM>)[]; tableRows: (string | Fields<typeof TABLE_CELL>)[][];
  ganttRows: Fields<typeof GANTT_ROW>[]; ganttBars: Fields<typeof GANTT_BAR>[]; ganttMarks: Fields<typeof GANTT_MARK>[];
  barItems: Fields<typeof BARS_ITEM>[]; barLineChart: Fields<typeof BARS_LINE>; barThreshold: Fields<typeof BARS_THRESHOLD>;
  flowNodes: Fields<typeof FLOW_NODE>[]; flowEdges: Fields<typeof FLOW_EDGE>[]; elements: ElementJson[]; nonEmptyElements: ElementJson[];
  json: unknown; takeaway: unknown; kicker: unknown; themeColors: unknown; themeVariants: unknown; themeFooter: unknown; themeSlot: unknown;
  elementBadge: string | Fields<typeof ELEMENT_BADGE>;
  badges: unknown; themePageLayouts: unknown; areas: unknown; background: unknown;
}
/** 型 T（型の名前か、選ぶ値の並び）の値の TS の型 */
export type Value<T> = T extends keyof SpecTypes ? Infer<(typeof SPEC_TYPE)[T]> : T extends readonly (infer U)[] ? U : unknown;
/** (要るキー, 書けるキー) の形の値 */
export type Fields<S extends Schema> = { -readonly [k in keyof S[0]]: Value<S[0][k]> } & { -readonly [k in keyof S[1]]?: Value<S[1][k]> };

/** Slides の型（@kumu/core/schema の SchemaType）。brief は早見表（kumu schema --brief）の短い名前 */
type SpecType<T = unknown> = SchemaType<T> & { readonly brief?: string };
const ty = <K extends keyof SpecTypes>(name: K, label: string, check: (v: any) => boolean, jsonSchema: () => Obj, more: { brief?: string; explain?: (v: unknown) => string | undefined } = {}): SpecType<SpecTypes[K]> =>
  ({ name, label, check: check as (v: unknown) => v is SpecTypes[K], jsonSchema, ...more });

/** 自己説明的な型名 → 型（止める文の説明・合うか・JSON Schema・早見表の名前・TS の型を 1 か所に持つ） */
export const SPEC_TYPE: { readonly [K in keyof SpecTypes]: SpecType<SpecTypes[K]> } = {
  references: { ...referencesType, brief: "出典定義" },
  facts: { ...factsType, brief: "事実定義" },
  source: { ...sourceType, brief: "記法か出典参照配列" },
  referenceIds: { ...referenceIds, brief: "事実 ID 配列" },
  referenceFile: ty("referenceFile", "空でない参照ファイルパス", (v) => typeof v === "string" && !!v.trim(), () => ({ type: "string", minLength: 1 })),
  suppress: { ...suppressType(SLIDES_RULES), jsonSchema: () => ({ $ref: "#/$defs/suppress" }), brief: '[{"rule", "reason", "match"?}]' },
  string: ty("string", "文字列", (v) => typeof v === "string", () => ({ type: "string" }), { brief: "文字" }),
  stringOrNumber: ty("stringOrNumber", "文字列か数", (v) => typeof v === "string" || _num(v), () => ({ type: ["string", "number"] }), { brief: "文字か数" }),
  markup: ty("markup", "記法つきの文字列", (v) => typeof v === "string", () => ({ type: "string", description: MD }), { brief: "記法" }),
  nonNegativeNumber: ty("nonNegativeNumber", "0 以上の数", (v) => _num(v) && v >= 0, () => ({ type: "number", minimum: 0 }), { brief: "0 以上の数" }),
  number: ty("number", "数（負の数も書ける）", _num, () => J_NUM, { brief: "数（0・負も書ける）" }),
  positiveNumber: ty("positiveNumber", "0 より大きい数", _pos, () => J_POS, { brief: "正の数" }),
  integer: ty("integer", "整数", _int, () => ({ type: "integer" }), { brief: "整数" }),
  positiveInteger: ty("positiveInteger", "1 以上の整数", (v) => _int(v) && v >= 1, () => ({ type: "integer", minimum: 1 }), { brief: "1 以上" }),
  nonNegativeInteger: ty("nonNegativeInteger", "見出しの行の数（0 以上の整数）", (v) => _int(v) && v >= 0, () => ({ type: "integer", minimum: 0 }),
    { brief: "0 以上の行の数", explain: (v) => (typeof v === "boolean" ? `true・false は書けない（${Number(v)} に変える。0 はなし、1 は先頭 1 行）` : undefined) }),
  boolean: ty("boolean", "true か false", (v) => typeof v === "boolean", () => ({ type: "boolean" }), { brief: "真偽" }),
  color: ty("color", `色の名前（${ROLE_COLOR_NAMES.join("・")}。6 桁は書けない。値はテーマのファイルで決める）`, _color, () => J_COLOR, { brief: "色" }),
  width: ty("width", '0 より大きい数（in）か "fit"（tag だけ。中身の文字の幅にする）', (v) => _pos(v) || v === "fit",
    () => ({ anyOf: [J_POS, { const: "fit" }], description: '幅（in）。tag は "fit" で中身の文字の幅' }), { brief: '正の数か "fit"' }),
  rowHeight: ty("rowHeight", "0 より大きい数（in）か、行ごとのその並び", (v) => _pos(v) || (list(v) && v.length > 0 && v.every(_pos)),
    () => ({ anyOf: [J_POS, { type: "array", items: J_POS }], description: "行の高さの最小（in）。行ごとに並べてもよい" }), { brief: "正の数か行ごとの並び" }),
  elements: ty("elements", "部品の並び", list, () => ({ type: "array", items: { $ref: "#/$defs/element" } }), { brief: "部品の並び" }),
  nonEmptyElements: ty("nonEmptyElements", "1 つ以上の部品の並び", (v) => list(v) && v.length > 0, () => ({ type: "array", items: { $ref: "#/$defs/element" }, minItems: 1 }), { brief: "部品の並び" }),
  pageFiles: ty("pageFiles", "ページかデッキのファイルのパス（.json）の並び", (v) => list(v) && v.length > 0 && v.every((x) => typeof x === "string" && x.endsWith(".json")),
    () => ({ type: "array", items: { type: "string", pattern: "\\.json$" }, minItems: 1, description: "ページかデッキのファイルのパス" })),
  pageFile: ty("pageFile", "ページのファイルのパス（.json）", (v) => typeof v === "string" && v.endsWith(".json"), () => ({ type: "string", pattern: "\\.json$" })),
  elementIds: ty("elementIds", "部品の id の並び（1 つ以上）", (v) => _strs(v) && v.length > 0, () => ({ type: "array", items: { type: "string" }, minItems: 1 })),
  point: ty("point", '部品の id（"<id>.<辺>" で出る辺・入る辺。辺は top・bottom・left・right）か [x, y]', (v) => typeof v === "string" || (list(v) && v.length === 2 && v.every(_num)),
    () => ({ anyOf: [{ type: "string", description: '部品の id。"<id>.<辺>"（辺は top・bottom・left・right）で出る辺・入る辺を指す（両端に書く）' }, { type: "array", items: J_NUM, minItems: 2, maxItems: 2 }] }),
    { brief: "id（id.辺）か [x, y]" }),
  cardItems: ty("cardItems", '[{"title": 見出し, "text": 説明}, …]', (v) => list(v) && v.every(isDict),
    () => ({ type: "array", items: { type: "object", properties: { title: { type: "string", description: "見出し" }, text: { type: "string", description: "説明（記法つき）" } },
      required: ["title", "text"], additionalProperties: false } })),
  flowNodes: ty("flowNodes", '[{"id": 名前, "text": 文字, …tag のキー}, …]', (v) => list(v) && v.length > 0 && v.every(isDict), () => ({ type: "array", items: jsSub(FLOW_NODE, "node"), minItems: 1 })),
  flowEdges: ty("flowEdges", '[{"from": ノードの id, "to": ノードの id, …}, …]', (v) => list(v) && v.length > 0 && v.every(isDict), () => ({ type: "array", items: jsSub(FLOW_EDGE, "edge"), minItems: 1 })),
  strings: ty("strings", '文字列の並び（["…", "…"]）', (v) => _strs(v), () => ({ type: "array", items: { type: "string" } }), { brief: "文字の並び" }),
  listItems: ty("listItems", '["文字", {"title": 見出し, "text": 文字, "icon"・"num"・"image": 印}, …]（文字は記法が書ける）', (v) => list(v) && v.length > 0 && v.every((x) => typeof x === "string" || isDict(x)),
    () => ({ type: "array", items: { anyOf: [js("markup"), jsListItem()] }, minItems: 1, description: "項目。文字だけなら記法つきの文字で書く" }), { brief: "項目の並び。記法か {…}" }),
  tableRows: ty("tableRows", '[["見出しの行", …], ["セル", {"text": "セル", "colspan": 2}, …], …]（セルは記法つきの文字か {"text": …, …}）',
    (v) => list(v) && v.length > 0 && v.every((x) => list(x) && x.every((c) => typeof c === "string" || isDict(c))) && v[0].length > 0,
    () => { const row = { type: "array", items: { anyOf: [js("markup"), jsCell()] } };
      return { type: "array", prefixItems: [{ ...row, minItems: 1 }], items: row, minItems: 1,
        description: '1 行目が見出しの行。セルは記法つきの文字か {"text": …}。結合したセルが覆う位置には、セルを書かない（HTML と同じ。上の rowspan が全部の列を覆う行は []）' }; },
    { brief: "行の並び。セルは記法か {…}" }),
  positiveNumbers: ty("positiveNumbers", "正の数の並び", (v) => list(v) && v.every((x) => _num(x) && x > 0), () => ({ type: "array", items: { type: "number", exclusiveMinimum: 0 }, description: "比" }), { brief: "比の並び" }),
  periods: ty("periods", '列の名前の並び（["10 月", "11 月", …]）', (v) => _strs(v) && v.length > 0, () => ({ type: "array", items: { type: "string" }, minItems: 1, description: "列の名前（月・週）。左から 1 列目" })),
  ganttRows: ty("ganttRows", '[{"name": 項目, "bars": [{"from": 列, "to": 列, …}], "marks": [{"at": 位置, "text": 言葉}], "note": 補足}, …]', (v) => list(v) && v.length > 0 && v.every(isDict),
    () => ({ type: "array", minItems: 1, items: { type: "object", properties: { name: { type: "string", description: "項目（表のセル。記法なし）" }, bars: jsGanttBars(),
      marks: jsGanttMarks(), note: { type: "string", description: "補足（右の列。記法なし）" } },
    required: ["name"], additionalProperties: false } })),
  barItems: ty("barItems", '[{"name": 名前, "value": 0 以上の数}, …]（series を書いたら {"name": 名前, "values": [系列ごとの数, …]}）', (v) => list(v) && v.length > 0 && v.every(isDict),
    () => ({ type: "array", minItems: 1, items: { type: "object", properties: { name: { type: "string", description: "棒の名前" },
      value: { type: "number", minimum: 0, description: "数（棒の端に書く。1 系列のとき）" },
      values: { type: "array", items: { type: "number", minimum: 0, maximum: B_VMAX }, minItems: 2, maxItems: 4, description: "系列ごとの数（series の順に、系列の数だけ）" },
      highlight: { type: "boolean", description: "この棒を強調する（ACCENT の色。ほかの棒は灰色になる。series とは書けない）" },
      tentative: { anyOf: [{ type: "boolean" }, { type: "array", items: { type: "integer", minimum: 1 }, minItems: 1 }],
        description: "確定していない数（仮・見込み・予想）。点線で描く。series を書いたら、系列の番号（1 から）の並びでその系列だけを指せる" } },
      required: ["name"], oneOf: [{ required: ["value"], not: { required: ["values"] } }, { required: ["values"], not: { required: ["value"] } }], additionalProperties: false } })),
  barLineValues: ty("barLineValues", "0 以上の数の並び（items の順）", (v) => list(v) && v.length > 0 && v.every((x) => _num(x) && x >= 0), () => ({})),
  barSeries: ty("barSeries", "系列の名前の並び（2〜4 個。1 系列なら series を書かず、items に数を 1 つずつ書く）", (v) => _strs(v) && 2 <= v.length && v.length <= B_SERIES.length,
    () => ({ type: "array", items: { type: "string", minLength: 1 }, minItems: 2, maxItems: B_SERIES.length, uniqueItems: true, description: "系列の名前（凡例に書く）" })),
  barLineChart: ty("barLineChart", '{"values": [数, …], "unit": 単位, "caption": 何の数か}', isDict,
    () => ({ type: "object", properties: { values: { type: "array", items: { type: "number", minimum: 0 }, minItems: 1, description: "棒ごとの数（items の順。数は棒と同じだけ）" },
      unit: { type: "string" }, caption: { type: "string", description: "何の数か（段の左上に書く）" } },
    required: ["values"], additionalProperties: false })),
  barThreshold: ty("barThreshold", '{"value": 数, "label": 何の線か}', isDict,
    () => ({ type: "object", properties: { value: { type: "number", minimum: 0 }, label: { type: "string", description: "何の線か（「目標」。札は「目標 90 分」）" } },
      required: ["value"], additionalProperties: false })),
  ganttBars: ty("ganttBars", '[{"from": 列, "to": 列, "text": 文字, "status": "plan"・"tbd"・"done"・"critical"}, …]', (v) => list(v) && v.every(isDict), jsGanttBars),
  ganttMarks: ty("ganttMarks", '[{"at": 位置, "text": 言葉}, …]', (v) => list(v) && v.every(isDict), jsGanttMarks),
  positiveIntegers: ty("positiveIntegers", "1 から始まる番号の並び", (v) => list(v) && v.every((x) => _int(x) && x > 0), () => ({ type: "array", items: { type: "integer", minimum: 1 }, description: "1 から始まる番号" }),
    { brief: "1 からの番号の並び" }),
  json: ty("json", "JSON の値（オブジェクト・配列など）", (v) => v !== undefined, () => ({ description: "JSON の値（オブジェクト・配列など）" })),
  lineSpan: ty("lineSpan", "[始め, 終わり]（1 から数える行の番号。両端を含み、始め ≦ 終わり）", (v) => list(v) && v.length === 2 && v.every((x) => _int(x) && x > 0) && v[0] <= v[1],
    () => ({ type: "array", items: { type: "integer", minimum: 1 }, minItems: 2, maxItems: 2, description: "[始め, 終わり]（1 から数える行の番号。両端を含む）" })),
  barValues: ty("barValues", "0 以上の数の並び", (v) => list(v) && v.length > 0 && v.every((x) => _num(x) && x >= 0), () => ({})),
  barTentative: ty("barTentative", "true か、1 から始まる系列の番号の並び（series を書いたときに、その系列だけを指す）", (v) => typeof v === "boolean" || (list(v) && v.length > 0 && v.every((x) => _int(x) && x > 0)), () => ({})),
  columnAligns: ty("columnAligns", '列ごとの left・center・right の並び（["left", "right", "right"]）', (v) => list(v) && v.length > 0 && v.every((a) => has(ALIGN, a)),
    () => ({ type: "array", items: { enum: Object.keys(ALIGN) }, minItems: 1, description: "列ごとの寄せ" })),
  tableFills: ty("tableFills", '[[行, 列, 色], …]（rows の何番目かで、見出しの行が 1 行目・いちばん左の列が 1 列目。"all" はその列か行の全部）',
    (v) => list(v) && v.every((x) => list(x) && x.length === 3 && x.slice(0, 2).every((i) => i === "all" || (_int(i) && i >= 1)) && _color(x[2])),
    () => ({ type: "array", items: { type: "array", prefixItems: [J_FILL_AT, J_FILL_AT, J_COLOR], minItems: 3, maxItems: 3 },
      description: '[行, 列, 色]。rows の何番目かで数え、見出しの行が 1 行目、いちばん左の列が 1 列目。"all" はその列か行の全部（[3, "all", "ACCENT_SOFT"] は見出しの次の次の行）' })),
  stringOrInteger: ty("stringOrInteger", "文字列か整数", (v) => typeof v === "string" || _int(v), () => ({ type: ["string", "integer"] }), { brief: "文字か整数" }),
  takeaway: ty("takeaway", '"文字" か {"text": …, "subtitle": …, "shape": "rectangle"・"round-rectangle"}',
    (v) => typeof v === "string" || (isDict(v) && typeof v.text === "string" && Object.keys(v).every((k) => k === "text" || k === "subtitle" || k === "shape")
      && typeof (v.subtitle ?? "") === "string" && (v.shape === undefined || (RECT_SHAPES as readonly string[]).includes(v.shape))),
    () => ({ anyOf: [{ type: "string" }, { type: "object", properties: { text: { type: "string" }, subtitle: { type: "string" }, shape: { enum: [...RECT_SHAPES], description: "帯の輪郭（既定は round-rectangle）" } }, required: ["text"], additionalProperties: false }] })),
  kicker: ty("kicker", '"文字" か {"text": …, "num": …, "placement": "title"・"corner"}',
    (v) => typeof v === "string" || (isDict(v) && Object.keys(v).every((k) => k === "text" || k === "num" || k === "placement")
      && (v.text === undefined || (typeof v.text === "string" && v.text.trim().length > 0))
      && (v.num === undefined || (typeof v.num === "string" && v.num.trim().length > 0))
      && (v.placement === undefined || v.placement === "title" || v.placement === "corner")
      && ((v.placement ?? "title") === "corner" ? (v.text !== undefined || v.num !== undefined) : v.text !== undefined)),
    () => ({ anyOf: [{ type: "string" }, { type: "object", properties: { text: { type: "string", minLength: 1 }, num: { type: "string", minLength: 1 }, placement: { enum: ["title", "corner"] } }, additionalProperties: false,
      if: { properties: { placement: { const: "corner" } }, required: ["placement"] }, then: { anyOf: [{ required: ["text"] }, { required: ["num"] }] }, else: { required: ["text"] } }] })),
  accentBar: ty("accentBar", "{side: left・top, color: 色の役割}", (v) => isDict(v) && ["left", "top"].includes(v.side) && _color(v.color) && Object.keys(v).every((k) => k === "side" || k === "color"),
    () => ({ type: "object", properties: { side: { enum: ["left", "top"] }, color: J_COLOR }, required: ["side", "color"], additionalProperties: false })),
  inlineTheme: ty("inlineTheme", "テーマのオブジェクト（名前は theme_name、パスは theme_file に書く）", isDict,
    () => ({ $ref: "#/$defs/themeInline" })),
  themeColors: ty("themeColors", `役割の名前（${ROLE_COLOR_NAMES.filter((n) => n !== "ON_INVERSE").join("・")}）→ 6 桁の色（# は付けない）`,
    (v) => isDict(v) && Object.entries(v).every(([k, c]) => THEME_COLOR_KEYS.includes(k) && typeof c === "string" && HEX6.test(c)),
    () => ({ type: "object", properties: Object.fromEntries(THEME_COLOR_KEYS.map((k) => [k, { type: "string", pattern: "^[0-9A-Fa-f]{6}$" }])), additionalProperties: false,
      description: "役割の名前 → 6 桁の色（# は付けない）。書かない役割は navy の色、テーマに入れない色は既定の値" })),
  themeVariants: ty("themeVariants", '{"pageLayout": 版面の名前, "tone": "dark"・"accent"・"light", "backgroundColor": 色の名前} の並び（並びの順が variant の番号）',
    (v) => list(v) && v.every((x) => isDict(x) && Object.keys(x).every((k) => ["pageLayout", "tone", "backgroundColor"].includes(k))
      && has(TONES, x.tone ?? "dark") && typeof (x.pageLayout ?? "") === "string" && (x.backgroundColor === undefined || _color(x.backgroundColor))),
    () => ({ type: "array", items: { type: "object", properties: {
      pageLayout: { type: "string", not: { const: "section" }, description: "このパターンの版面（cover 系・divider 系の版面の名前。既定は cover・divider）。置き物は版面の areas の content に書く" },
      tone: { enum: Object.keys(TONES), description: "地の明るさ（文字とフッターの色）。既定は dark" },
      backgroundColor: { ...J_COLOR, description: "地の色。既定は INVERSE" } }, additionalProperties: false },
    description: "表紙・扉のパターン（並びの順が variant の番号）。書かなければ 1 番だけ（地は INVERSE、tone は dark、版面は cover・divider）" })),
  themeFooter: ty("themeFooter", '{"copyright": {x, y, w}, "pageNumber": {x, y, w}}（in）', isDict,
    () => ({ type: "object", properties: { copyright: J_SPOT, pageNumber: J_SPOT }, additionalProperties: false,
      description: "デッキ全体のフッター。copyright は著作権表示の文字の左端・上端・幅、pageNumber はページ番号の枠（in）。書かない値は既定（0.6・7.08・10.73 と 11.73・7.08・1.0）" })),
  themeSlot: ty("themeSlot", "{x, y, w}（in）", isDict, () => J_SPOT),
  elementBadge: ty("elementBadge", '"札の文字" または {"text": 札の文字, "backgroundColor": 色}', (v) => typeof v === "string" || isDict(v), () => ({ anyOf: [{ type: "string" }, jsSub(ELEMENT_BADGE, "elementBadge")] })),
  badges: ty("badges", '[{"text": 札の文字, "backgroundColor": 色}, …]（1 つ以上）', (v) => list(v) && v.length > 0 && v.every(isDict), () => ({ type: "array", items: jsSub(BADGE, "badge"), minItems: 1 })),
  themePageLayouts: ty("themePageLayouts", '版面の名前 → {"extends": "page"・"cover"・"divider", "title": {x, y, w}, "body": {x, y, w, h}, "source"・"company"・"speaker": {x, y, w}, "areas": {名前: {x, y, w, h, content: 既定の中身の部品の並び}}}',
    (v) => isDict(v) && Object.values(v).every(isDict),
    () => ({ type: "object", propertyNames: { pattern: "^[a-z0-9-]+$", not: { const: "section" } }, additionalProperties: { type: "object", properties: {
      extends: { enum: ["page", "cover", "divider"], description: "元にする組み込みの版面（組み込みの名前の上書きには書かない）" },
      title: J_SPOT, body: { type: "object", properties: { x: J_N0, y: J_N0, w: J_POS, h: J_POS }, additionalProperties: false }, source: J_SPOT, company: J_SPOT, speaker: J_SPOT,
      areas: { type: "object", propertyNames: { pattern: "^[a-z0-9-]+$" }, additionalProperties: J_AREA } }, additionalProperties: false },
    description: "名前つきの版面。組み込み（page・cover・divider・image-left・image-right）と同じ名前は上書きし、新しい名前は extends を書く。x は見えている文字の左端、y は文字の枠の上端（in）" })),
  areas: ty("areas", '版面の領域の名前 → 部品の並び（{"image": [{"type": "image", …}]}）', (v) => isDict(v) && Object.values(v).every(list),
    () => ({ type: "object", propertyNames: { pattern: "^[a-z0-9-]+$" }, additionalProperties: { type: "array", items: { $ref: "#/$defs/element" } },
      description: "版面の領域の名前 → 部品の並び。領域の左上から本文と同じ決まりで積む。画像で w・h を書かなければ領域の大きさ" })),
  background: ty("background", '{"src": 画像, "fit": "cover"・"contain", "overlay": {"color": 色の名前, "opacity": 0〜1}, "tone": "dark"・"light"}',
    (v) => isDict(v) && typeof v.src === "string" && Object.keys(v).every((k) => ["src", "fit", "overlay", "tone"].includes(k)) && ["cover", "contain", undefined].includes(v.fit)
      && ["dark", "light", undefined].includes(v.tone) && (v.overlay === undefined || (isDict(v.overlay) && _color(v.overlay.color) && _num(v.overlay.opacity) && v.overlay.opacity >= 0 && v.overlay.opacity <= 1
        && Object.keys(v.overlay).every((k) => k === "color" || k === "opacity"))),
    () => ({ type: "object", properties: { src: { type: "string", description: "image の src と同じ書き方" }, fit: { enum: ["cover", "contain"], description: "既定は cover" },
      overlay: { type: "object", properties: { color: J_COLOR, opacity: { type: "number", minimum: 0, maximum: 1 } }, required: ["color", "opacity"], additionalProperties: false },
      tone: { enum: ["dark", "light"], description: "文字とフッターの色を決める地の明るさ。書かなければ overlay の色から" } }, required: ["src"], additionalProperties: false })),
};

/** 名前で引く型の表（JSON の型の名前は文字列で来る） */
const TYPE_BY_NAME: Readonly<Record<string, SpecType>> = SPEC_TYPE;
/** 型 t（SPEC_TYPE の名前か、選ぶ値の並び）の SchemaType */
const specType = (t: FieldType): SchemaType<unknown> => (typeof t === "string" ? TYPE_BY_NAME[t]! : s.enum(t));
/** 型 t の止める文の説明 */
export const specLabel = (t: FieldType): string => specType(t).label;
/** v が型 t（SPEC_TYPE の名前か、選ぶものの並び）に合うか。 */
export const specOk = (v: unknown, t: FieldType): boolean => specType(t).check(v);

/** よく書き間違える別の名前 → 書けるキー（その部品にあるものだけ使う） */
const SYNONYMS: Record<string, string[]> = {
  head: ["title", "name"], title: ["caption"], heading: ["title"], header: ["title"], widths: ["columnRatios", "itemRatios"], align: ["columnAlign"], body: ["text", "code"], content: ["text", "code"], label: ["caption"], url: ["src"], path: ["src"],
  data: ["items"], values: ["items"], bg: ["backgroundColor"], background: ["backgroundColor"], fill: ["backgroundColor"], fills: ["backgroundColors"], markFill: ["markColor"], color: ["markColor"], border: ["borderColor"],
};

/** k に近い書けるキー（@kumu/core/schema の nearKey にスライドの同義語表を渡す）。 */
export const nearKey = (k: string, keys: string[]): string | undefined => coreNearKey(k, keys, SYNONYMS);

/** o（dict）が schema の (要るキー, 書けるキー) と extra に合うか。合わなければ SourceOrigin 付きの KumuError で止める（@kumu/core/schema の validateObject）。 */
export function specCheck(o: unknown, schema: Schema, loc: string, extra: FieldMap | null = null, origin: SourceOrigin | undefined = getOrigin(o)): asserts o is Obj {
  if (schema === SPEC_DECK && isDict(o)) { checkThemeSelection(o, loc, origin); checkReferenceSelection(o, origin); }
  if (isDict(o)) {
    if (has(schema[1], "badge") && has(o, "badges"))
      throw new KumuError(`${loc}.badges: 部品の札は badge（1 つ。文字列か {text, backgroundColor?}）。ページ右上の複数札はページの badges`, origin && childOrigin(origin, "badges"));
    if (has(schema[1], "badges") && has(o, "badge"))
      throw new KumuError(`${loc}.badge: ページの札は badges（[{"text": …}] の配列）。部品の角・辺ならその部品の badge`, origin && childOrigin(origin, "badge"));
  }
  const fields = (m: FieldMap) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, specType(v)]));
  validateObject(o, fields(schema[0]), fields({ ...schema[1], ...(extra ?? {}) }), {
    loc, origin, synonyms: SYNONYMS, updateHint: true, allowTypeKey: schema !== SPEC_DECK && schema !== SPEC_THEME, // デッキとテーマに型はない
  });
  if (schema === SPEC_DECK && isDict(o) && isDict(o.theme)) checkInlineTheme(o.theme, `${loc}.theme`, origin ? childOrigin(origin, "theme") : undefined);
  if (isDict(o) && has(o, "suppress")) validateSuppressions(o.suppress, SLIDES_RULES, `${loc}.suppress`, origin ? childOrigin(origin, "suppress") : undefined);
}

/** 形式ごとのキーは、値の正しさと独立して排他にする（無視する内側のテーマも同じ）。 */
export function checkThemeSelection(o: Obj, loc: string, origin: SourceOrigin | undefined = getOrigin(o)): void {
  const keys = DECK_THEME_KEYS.filter((k) => has(o, k));
  if (keys.length > 1) throw new KumuError(`${loc}: theme・theme_name・theme_file は同時に書けない。1 つだけ選ぶ（theme は直書き、theme_name は名前、theme_file はパス）`, origin ? childOrigin(origin, keys[1]!) : undefined);
}

/** インラインはファイルのヘッダーを持たず、キーの誤りを /theme/... に結ぶ。 */
export function checkInlineTheme(o: Obj, loc: string, origin: SourceOrigin | undefined = getOrigin(o)): void {
  for (const k of ["apiVersion", "kind", "$schema"])
    if (has(o, k)) throw new KumuError(`${loc}.${k}: インラインのテーマには不要。${k} を外し、colors・font などテーマの値だけを書く`, origin ? childOrigin(origin, k) : undefined);
  specCheck(o, SPEC_THEME, loc, null, origin);
}

/** キー k の説明（型ごとのものがあれば、そちら）。 */
export const specUnit = (kind: string, k: string): string | undefined => SPEC_UNIT[`${kind}.${k}`] || SPEC_UNIT[k] || undefined;

/** 書く形の早見表（kumu schema --brief）。extra は composer の部品（新しい部品と、今の部品に足したキー） */
export function specBrief(extra: Record<string, Schema> = {}): string {
  const keys = (schema: Schema, kind = ""): string => {
    const [need, opt] = schema;
    return Object.entries({ ...need, ...opt }).map(([k, v]) => {
      const ty = typeof v === "string" ? TYPE_BY_NAME[v]!.brief ?? TYPE_BY_NAME[v]!.label : v.join("|");
      const u = specUnit(kind, k);
      return `${k}${k in need ? "*" : ""}（${ty}${u ? "。" + u : ""}）`;
    }).join(" ");
  };
  const lines = [`# ${API_VERSION} の早見表（全部は kumu schema。* は要るキー）`,
    `ファイルの先頭: {"apiVersion": "${API_VERSION}", "kind": "deck"・"page"・"element"}。deck は 1 ページ 1 ファイルを pages に並べる`,
    "色（使い方の名前。値はテーマが決める。文字の色は塗りと地から決まる）:\n" + ROLE_COLOR_NAMES.map((n) => `  ${n}: ${ROLE_COLORS[n]}`).join("\n"),
    "記法: **太字** <mark>強調</mark>（地に合う強調色＋太字、背景塗りなし） {32:文字}（32pt） [名前](URL) [名前](#p12)（p12.json のページ） <br>（段落の中の改行）。\\n で段落、どの段落も「- 」で始めると箇条書き", "",
    "## デッキ", "deck: " + keys(SPEC_DECK, "deck"), "", "## ページ（type。省くと page）"];
  lines.push(...Object.entries(SPEC_PAGE).map(([k, v]) => `${k}: ${keys(v, k)}`));
  lines.push("", "## 部品（type）", "どの部品にも: id（矢印の from・to で指す）、w（幅 in）、h（高さ in。row・stack・grid・gantt・list と icon・num・arrow は書かない）。"
    + "x・y は frame の中だけ");
  lines.push(...Object.entries(SPEC_EL).map(([k, v]) => `${k}: ${keys(v, k)}`));
  lines.push("  table の rows のセル（記法つきの文字か {…}）: " + keys(TABLE_CELL, "cell"), "  list の items の項目（記法つきの文字か {…}）: " + keys(LIST_ITEM, "item"), "  gantt の rows: " + keys(GANTT_ROW),
    "  gantt の bars: " + keys(GANTT_BAR), "  gantt の marks: " + keys(GANTT_MARK), "  bars の items の項目: " + keys(BARS_ITEM, "bitem"), "  bars の lineChart: " + keys(BARS_LINE), "  bars の threshold: " + keys(BARS_THRESHOLD),
    "  card の items の項目: " + keys(CARD_ITEM), "  flow の nodes の項目: " + keys(FLOW_NODE, "node"), "  flow の edges の項目: " + keys(FLOW_EDGE, "edge"));
  if (Object.keys(extra).length) {
    lines.push("", "## composer の部品（type。id・w・h と、frame の中の x・y も書ける）");
    lines.push(...Object.entries(extra).map(([k, v]) => (has(SPEC_EL, k) ? `${k} に足したキー: ${keys(v, k)}` : `${k}: ${keys(v, k)}`)));
  }
  return lines.join("\n");
}

const NO_SIZE_ = ["icon", "num", "arrow"], NO_H_ = ["row", "stack", "grid", "gantt", "list", "flow"];

/** 書く形の JSON Schema（kumu schema が出す）。extra は composer の部品（新しい部品と、今の部品に足したキー） */
export function specSchema(extra: Record<string, Schema> = {}): Obj {
  const head = { $schema: { type: "string", description: "この JSON Schema の場所（エディターの補完用。組むときは読まない）" }, apiVersion: { const: API_VERSION } };
  const obj = (kind: string, schema: Schema, extra: FieldMap | null = null, needType = true, k8s = "element"): Obj => {
    const [need, opt] = schema;
    const props: Obj = { type: { const: kind }, ...head, kind: { const: k8s } };
    for (const [k, v] of Object.entries({ ...need, ...opt, ...(extra ?? {}) })) {
      props[k] = described(v, specUnit(kind, k));
    }
    return { type: "object", properties: props, required: [...(needType ? ["type"] : []), ...Object.keys(need)], additionalProperties: false };
  };
  const defs: Obj = Object.fromEntries(Object.entries(SPEC_EL).map(([k, v]) => [`el_${k}`, obj(k, v, Object.fromEntries(Object.entries(_GEO).filter(([g]) => !(NO_SIZE_.includes(k) && (g === "w" || g === "h")) && !(NO_H_.includes(k) && g === "h"))))]));
  const exclusiveMarks = ["icon", "num", "image"].flatMap((a, i, ks) => ks.slice(i + 1).map((b) => ({ not: { required: [a, b] } })));
  defs.el_card.allOf = exclusiveMarks;
  const bodies = ["code", "src", "json"];
  defs.el_code.oneOf = bodies.map((k) => ({ required: [k], not: { anyOf: bodies.filter((o) => o !== k).map((o) => ({ required: [o] })) } }));
  defs.el_code.dependentRequired = { lines: ["src"] };
  defs.el_list.properties.items.items.anyOf[1].allOf = exclusiveMarks;
  defs.el_bars.if = { required: ["series"] };
  defs.el_bars.then = { properties: { items: { items: { required: ["values"] } } },
    allOf: Array.from({ length: B_SERIES.length - 1 }, (_, i) => i + 2).map((n) => ({
      if: { properties: { series: { minItems: n, maxItems: n } } },
      then: { properties: { items: { items: { properties: { values: { minItems: n, maxItems: n } } } } } },
    })) };
  defs.el_bars.else = { properties: { items: { items: { required: ["value"] } } } };
  Object.assign(defs, Object.fromEntries(Object.entries(SPEC_PAGE).map(([k, v]) => [`page_${k}`, obj(k, v, null, k !== "page", "page")])));
  for (const [k, v] of Object.entries(extra)) {
    if (!has(SPEC_EL, k)) defs[`el_${k}`] = obj(k, v, _GEO);
    else for (const [key, ty] of Object.entries({ ...v[0], ...v[1] })) defs[`el_${k}`].properties[key] = js(ty);
  }
  const els = [...Object.keys(SPEC_EL), ...Object.keys(extra).filter((k) => !has(SPEC_EL, k))];
  Object.assign(defs, { element: { oneOf: els.map((k) => ({ $ref: `#/$defs/el_${k}` })) }, page: { anyOf: Object.keys(SPEC_PAGE).map((k) => ({ $ref: `#/$defs/page_${k}` })) },
    deck: obj("deck", SPEC_DECK, null, false, "deck"), theme: obj("theme", SPEC_THEME, null, false, "theme"), suppress: suppressType(SLIDES_RULES).jsonSchema!() });
  delete defs.deck.properties.type;
  defs.deck.allOf = DECK_THEME_KEYS.flatMap((a, i) => DECK_THEME_KEYS.slice(i + 1).map((b) => ({ not: { required: [a, b] } })));
  defs.deck.allOf.push(...["references", "facts"].map((k) => ({ not: { required: [k, "references_file"] } })));
  delete defs.theme.properties.type;
  defs.themeInline = { ...defs.theme, properties: Object.fromEntries(Object.entries(defs.theme.properties).filter(([k]) => !["apiVersion", "kind", "$schema"].includes(k))) };
  const root = (ref: string, k8s: string): Obj => ({ allOf: [{ $ref: `#/$defs/${ref}` }], properties: { kind: { const: k8s } }, required: ["apiVersion", "kind"] });
  return { $schema: "https://json-schema.org/draft/2020-12/schema", $id: `https://github.com/mats16/kumu/${API_VERSION}`, title: `kumu のページ（${API_VERSION}）`,
    anyOf: [root("deck", "deck"), root("page", "page"), root("element", "element"), root("theme", "theme")], $defs: defs };
}

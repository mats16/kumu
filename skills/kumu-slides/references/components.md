# Page types and components

Every page type and component, with the keys it takes, a short example, and a rendered sample page. Each sample is a page of [the gallery deck](../examples/gallery/deck.json). Open the image to see how the component looks, and the JSON file to see a full page that uses it. The [paired examples](reading-examples.md) compare ways to show the same system, customer situation, figures and rules in Japanese and English.

The meaning and allowed values of each key are in `kumu schema --brief` (it matches the installed version). How to choose between components is in [authoring.md](authoring.md).

## Contents

- Keys every component takes
- Page types: `page`, `cover`, `divider`, `blank`, `spotlight`, badges, page layouts and backgrounds
- Text: `text`, `tag`
- Cards and numbers: `card`, `stat`
- Lists and marks: `list`, `num`, `icon`
- Tables and code: `table`, `code`
- Charts and schedules: `bars`, `gantt`
- Layout: `row`, `stack`, `grid`, [`frame`](#frame), [`group`](#group), [complex architecture](#complex-architecture-in-a-frame) and [coordinate examples](#from-relationships-to-coordinates)
- Diagrams: `flow`, `box`, `arrow`, `image`

## Keys every component takes

- `class`: space-separated [CSS theme](themes.md) classes on a built-in slide component, e.g. `"class": "summary highlight"`. Prefer a class over repeating visual settings on each page.

- `id`: a name that `arrow` `from`/`to` points at.
- `w`: width in inches. Usually leave it out; components size themselves. Inside a `frame` or `group`, write `w` except on `icon`, `num` and `arrow`. `tag` also takes `"fit"` (as wide as its text).
- `h`: height in inches. Never on `row`, `stack`, `grid`, `gantt`, `list`, `flow`, `icon`, `num`, `arrow`; required on `frame` and `group`.
- `x`, `y`: position in inches from the top left of the enclosing `frame` or `group`. Omit both elsewhere.

Units: text sizes and line widths are in pt (`fontSize`, `titleFontSize`, `paragraphSpacing`, `borderWidth`, `lineWidth`); lengths are in inches (`w`, `h`, `x`, `y`, `gap`, `padding`, `itemPitch`, `offset`, `depth`, `icon` `size`); `lineSpacing` is a percentage (100 is single spacing). Color keys take a role name: `backgroundColor`, `color`, `borderColor`, `accentBar.color`, `markColor`. The names follow CSS: `backgroundColor` is the ground of a box, `color` is the text color, and `borderColor` is the outline. Where a box has a `backgroundColor`, the text color follows from it, so `text`, `tag` and table cells with a ground stop on `color`; for emphasis on a ground write `<mark>…</mark>`.

Names: `title` is a page or component heading; `name` identifies a deck, series, category, or Gantt task; `caption` says what a number or chart measures; `label` is a short annotation on an arrow or reference line. `text` is body content, `subtitle` a subheading, `kicker` a category above the title, and `lead` the introduction. Plain list items, table cells, and takeaways may still be strings; use objects only for extra settings. These names aim to reduce ambiguity; their effect on AI generation has not been measured.


## Page types

### `page`

A body page: kicker, title, lead, body, takeaway (the conclusion in a dark band at the bottom), citation (the source line). `factIds` ties the page to ledger facts without drawing anything ([sources and facts](authoring.md#sources-and-facts-refs-factids-citation)). `type` may be left out. Almost every gallery page is one ([cards.json](../examples/gallery/cards.json)).

```json
{"apiVersion": "slides/v1", "kind": "page",
 "title": "集計を待つ時間が半分になった", "lead": "4 月と 7 月の月の平均を比べた",
 "body": [{"type": "stat", "value": "52", "unit": "%", "caption": "待ち時間の削減"}],
 "takeaway": {"text": "人の手を通るのは、最後の確かめだけ", "subtitle": "夜間の呼び出しもなくなった"},
 "citation": "出典: [運用記録](https://example.com/ops)"}
```

Keys: `title` (required), `kicker` (normally a string), `lead`, `badges` ([badges](#badges)), `body`, `takeaway` (normally a string or `{"text", "subtitle"}`), `citation` (the source line under the body, markup), `factIds` (IDs of the facts this page states from the deck’s [ledger](../../kumu-core/references/ledger.md)), `speakerNotes`, `authorNotes`, `suppress` ([reasoned suppression](lint.md#reasoned-suppression-suppress)), `pageLayout`, `areas`, `background`.

Per-page overrides / composer expansion targets (normally omitted and left to the composer such as `--composer sharp`): `kicker` as an object `{"text"?: string, "num"?: string, "placement"?: "title" | "corner"}` (`corner` draws a top-left tab 0.34 in tall with `num` on `ACCENT` and `text` on `INVERSE`; `title` requires `text`; `corner` requires at least one of `text` or `num`), `badgePlacement` (`"slot"` default, or `"corner"` for square 0.34 in badges at the top-right corner), and `takeaway.shape` (`"rectangle"` or `"round-rectangle"`). Sample: [sharp.json](../examples/gallery/sharp.json)

![sharp](../examples/gallery/previews/sharp.webp)

### `cover`

The first page. [cover.json](../examples/gallery/cover.json)

![cover](../examples/gallery/previews/cover.webp)

```json
{"apiVersion": "slides/v1", "kind": "page", "type": "cover",
 "kicker": "社内勉強会", "title": "データ基盤の\n見直し", "subtitle": "取り込みから集計までを 1 つにする", "speaker": {"name": "データ基盤チーム"}}
```

Keys: `title` (required; `\n` breaks the line, put it between phrases), `kicker` (optional, string only; a line above the title for the audience, the event or the date. Leaving it out draws the same page as `""`), `badges`, `subtitle`, `speaker`, `variant` (pattern number from the theme's `cover` list; 1 without one), `speakerNotes`, `authorNotes`, `suppress`, `areas`, `background`. Per-page override / composer target: `badgePlacement` (`"slot"` default, or `"corner"`).

Omit `speaker` to show the configured [author](install.md#user-settings) and the default company. To replace the whole byline on this slide, supply an object such as `"speaker": {"name": "Aki Tanaka", "role": "CTO", "company": "Acme"}`. Each field is an optional plain string. The example above shows only the team name. Missing fields stay hidden, including the company even when a theme sets one. `"speaker": {}` hides all three fields. The copyright notice stays unchanged.

### `divider`

A chapter divider. [divider.json](../examples/gallery/divider.json)

![divider](../examples/gallery/previews/divider.webp)

```json
{"apiVersion": "slides/v1", "kind": "page", "type": "divider", "num": "01", "title": "部品と並べ方", "subtitle": "文字・カード・数字・表・図"}
```

Keys: `num` (required, a string such as `"01"`), `title` (required), `badges`, `subtitle`, `variant`, `speakerNotes`, `authorNotes`, `suppress`, `areas`, `background`. Per-page override / composer target: `badgePlacement` (`"slot"` default, or `"corner"`).

### `blank`

A free page without a title, for a full-page diagram or statement. [slide.json](../examples/gallery/slide.json), on a dark ground: [dark.json](../examples/gallery/dark.json)

![slide](../examples/gallery/previews/slide.webp) ![dark slide](../examples/gallery/previews/dark.webp)

```json
{"apiVersion": "slides/v1", "kind": "page", "type": "blank", "backgroundColor": "INVERSE", "footer": false,
 "body": [{"type": "text", "text": "{28:**濃い地の型のないページ**}"}]}
```

Keys: `backgroundColor` (ground color), `badges`, `footer` (`false` drops the footer and page number; badges stay), `body`, `citation`, `factIds`, `speakerNotes`, `authorNotes`, `suppress`, `pageLayout`, `areas`, `background`. Per-page override / composer target: `badgePlacement` (`"slot"` default, or `"corner"`). On a dark `backgroundColor`, text without a fill turns white on its own.

### `spotlight`

Repeats another page and covers everything except the components you name with semi-transparent black (60% opacity), to lead the eye to them while you talk (the title, takeaway band and footer are covered too). Give the components an `id` on the base page, then write one small file per highlight. [spotlight.json](../examples/gallery/spotlight.json) covers [diagram.json](../examples/gallery/diagram.json) except `etl`, `lake` and the arrow between them, and writes a line below them. When to use it (walking through a diagram, marking sections on an agenda, emphasis): [authoring.md](authoring.md#when-to-use-spotlight-pages).

![spotlight](../examples/gallery/previews/spotlight.webp)

```json
{"apiVersion": "slides/v1", "kind": "page", "type": "spotlight", "base": "03-arch.json", "focus": ["etl", "lake"],
 "text": "**毎晩、取り込んだデータをデータレイクに集める**", "speakerNotes": "毎晩の取り込みを話す"}
```

Keys: `base` (required; the page file to repeat, relative to this file), `focus` (required; one or more `id`s on the base page, including `flow` node ids), `separate`, `margin`, `text`, `fontSize`, `speakerNotes`, `authorNotes`, `suppress`.

- By default all `focus` components are left uncovered in one rectangle that encloses them with a margin (`margin`, in inches; 0.3 by default), so the arrows and space between them stay visible too.
- `text` writes one statement on top of the cover in white bold (markup allowed; `fontSize` sets its size in pt, 24 by default). It goes 0.5 in below the uncovered area, centered left to right on it. If the middle of the text would sit on the base page's text, it moves further down past that text. It avoids text frames inside components, including chart labels; for tables it reserves the whole laid-out table, including empty cells, because text can expand its rows. Images, icons and outlines are ignored. A slight overlap is allowed: the ends of a long line, or up to a third of the text's height. Only when that takes it more than 2 in away from the uncovered area, or off the page, does it go above instead. Its frame is centered on the uncovered area and as wide as the body allows, so the line stays centered under the area and wraps only when it is longer than that. Vertically it can use space outside the body, while avoiding text in other areas and the footer. Keep it to one or two lines: say what to look at, not a second title. When it fits on neither side, it goes just below the area and lint shows a `build/warning` warning; shorten the text, lower `fontSize`, or change `focus`.
- `"separate": true` leaves each component uncovered on its own with the same margin and covers what lies between them. Uncovered areas that would end up less than 0.3 in apart are joined into one rectangle that encloses them. Use it for components far apart on the page.

- The page is built from the base page every time, so fix text and layout in the base page; the spotlight page follows. With `plan` or `apply`, selecting the base page by number with `--pages` also selects its spotlight pages. Paths through symlinks that read the same file select the same pages. If the base is absent from the deck, select the spotlight by its own page number. Selecting a spotlight alone selects that step. List the spotlight page in `pages` of `deck.json` where it should appear, usually right after the base page.
- The base page's `speakerNotes` and `authorNotes` are not copied; write the notes for this step on the spotlight page. Its `badges` are drawn and covered like the rest of the page; a spotlight page cannot write its own.
- `base` must be a single page or element file, not a deck or another spotlight page. An `id` that is not on the base page stops the build with the ids it has.
- `kumu pages` and lint findings point at the base page's file for the page content.

### Badges

`badges` puts small labels at the top right of a page, in the kicker row: what the page is about (`GA`, `Beta`), who it is for (`社内向け`, `ワークショップ`), or how to handle it (`Confidential`). They describe the page itself, so they sit outside the body. An element’s `badge` follows a card or image; a `tag` occupies its own place in the body.
[badges.json](../examples/gallery/badges.json)

![badges](../examples/gallery/previews/badges.webp)

```json
{"apiVersion": "slides/v1", "kind": "page", "title": "取り込みの予約",
 "badges": [{"text": "Beta", "backgroundColor": "STAGE_PREVIEW"}, {"text": "Confidential"}],
 "body": [{"type": "text", "text": "毎晩の取り込みを、時刻を決めて予約できる"}]}
```

- Each badge is `{"text", "backgroundColor"}`; `text` is required and is one line without markup. The text color follows from `backgroundColor`: the preferred role is kept when its contrast against the resolved theme color reaches 4.5:1; otherwise readable light or dark ink is selected. On `ACCENT` the text is `ON_ACCENT` (white), the same as number marks; lint checks bold text on `ACCENT` against 3:1. Without `backgroundColor` the badge is an outline (text `TEXT`, border `RULE`; on dark grounds `ON_INVERSE` and `ON_INVERSE_MUTED`). For release stages use `STAGE_GA`, `STAGE_PREVIEW`, `STAGE_PUBLIC_PREVIEW` and `STAGE_OSS`.
- Badges are right-aligned in the theme's `badgeSlot` and drawn left to right in the order written. The size is fixed (10 pt bold, 0.26 in high), so the same badge looks the same on every page.
- On a `page`, a badge intersecting the kicker frame shortens that frame to 0.15 in before the leftmost intersecting badge; the title keeps its full width. Moving badges to another row leaves the kicker width unchanged. A kicker that would wrap there gives a warning: shorten the kicker or drop a badge. Badges that do not fit in the `badgeSlot` width stop the build.
- Badges are page properties, not deck settings: write them on every page they belong to. The same `text` with a different `backgroundColor` on another page gives a warning, so a badge keeps one look across the deck.
- A badge whose text reads as a confidentiality mark (`Confidential`, `Internal Only`, `社外秘`, …) gives one `text/confidential` warning for the deck, listing the pages. The deck `name` is only a name: a suffix such as `｜Internal Only` no longer goes into the footer.
- A body or area component under the badge row (on a `blank` page with a full-page image, for example) gives a warning.

### Page layouts and backgrounds

`pageLayout: "image-left"` or `"image-right"` gives half the page to an image placed in `areas.image`; the body flows in the other half. [image_left.json](../examples/gallery/image_left.json)

`background` lays an image under the whole page. With a dark `overlay` (or `"tone": "dark"`), the title, body text without a `backgroundColor`, and footer turn white. [background.json](../examples/gallery/background.json)

![image-left](../examples/gallery/previews/image_left.webp) ![background](../examples/gallery/previews/background.webp)

```json
{"pageLayout": "image-left",
 "areas": {"image": [{"type": "image", "src": "assets/photo.png", "fit": "cover", "alt": "作業の写真"}]}}
```

```json
{"background": {"src": "assets/wide.png", "fit": "cover", "overlay": {"color": "INVERSE", "opacity": 0.9}, "tone": "dark"}}
```

`background` keys: `src` (required; written like `image` `src`), `fit` (`cover` or `contain`), `overlay` (`{"color", "opacity"}`), `tone` (`dark` or `light`; decided from the overlay when left out). A theme can name more layouts in `pageLayouts`; `cover` and `divider` take `areas` and `background` but not `pageLayout`.

## Text

### `text`

Paragraphs, bullets and boxed text. [text.json](../examples/gallery/text.json)

![text and label](../examples/gallery/previews/text.webp)

```json
{"type": "text", "text": "- 型をそろえる\n- 重複を外す", "backgroundColor": "PANEL", "padding": 0.2}
{"type": "text", "text": "**定着**", "shape": "chevron", "backgroundColor": "INVERSE", "align": "center"}
```

Keys: `text` (required, markup), `fontSize` (pt), `color`, `bold`, `align` (`left`/`center`/`right`), `valign` (`top`/`middle`/`bottom`), `mono`, `lineSpacing` (%), `paragraphSpacing` (pt between paragraphs), `backgroundColor` (cannot be written with `color`), `borderColor`, `dash`, `borderWidth` (pt), `padding` (in), `shape` (`rectangle`, `round-rectangle`, `pill`, `ellipse`, `chevron`, `home-plate`, `folded-corner`, `can`; a box with a `backgroundColor` is `round-rectangle` when left out, `pill` rounds the ends by half the short side).

Markup works in `text`, table cells, `citation` and list items: `**bold**`, `<mark>accent bold</mark>`, `{32:text}` (32pt), `[name](https://…)`, `[name](#cards)` (link to the page in `cards.json`), `<br>` (break inside a paragraph), `\n` (new paragraph; paragraphs all starting with `- ` become bullets).

`<mark>` applies bold and the emphasis color for the ground, without a background fill. It is separate from `markColor` (the list number or icon color). Nesting, escapes and fields that reject emphasis: [authoring.md](authoring.md#markup).

### `tag`

A small tag or pill: release stage, a command name, a node in a diagram. Same page as `text` above.

```json
{"type": "tag", "text": "GA", "w": "fit", "backgroundColor": "STAGE_GA"}
```

Keys: `text` (required), `fontSize`, `color`, `bold`, `align`, `mono`, `padding`, `backgroundColor` (`PANEL` when left out; cannot be written with `color`), `shape` (`round-rectangle` default, `rectangle`, `pill`).

### Element `badge`

One filled label attached to a `card` or `image`, including elements inside `areas`. It follows the element through layout changes. [element_badges.json](../examples/gallery/element_badges.json)

![element badges](../examples/gallery/previews/element_badges.webp)

```json
{"type": "card", "title": "自動化", "borderColor": "ACCENT", "badge": "推奨"}
{"type": "image", "src": "assets/after.png", "borderColor": "ACCENT", "badge": "改善後"}
```

`badge` is a string or `{"text", "backgroundColor"?}`. Text is one nonempty plain line; markup, links and line breaks stop the build. The label is 10pt bold, 0.26 in tall, with width measured from its text. Its width must fit the parent. Position, shape, font size and text color have no individual overrides.

The label straddles the top border near the right corner: its vertical center sits on the border, so the label extends 0.13 in outside the parent. It slides left to avoid text, marks and nearby elements, then tries the bottom border. Labels on vertically aligned siblings share their right edge within each top/bottom band; horizontal rows stay independent. Other elements, frame/page bounds, page badges and footers are obstacles; a label may move to the bottom if the top border touches a frame or page boundary. If no place fits, the build warns with ways to shorten the text or enlarge the parent. For `contain` images with readable local dimensions, the label follows the visible image bounds after fitting; `cover` uses the full slot. URL images and formats without readable dimensions use the allocated slot. Image subjects are not detected. Spotlight holes include the attached label, even with a small margin.

The label sits on the parent's top edge, a little in from the right corner. With no `backgroundColor`, it is filled with the parent's border color (`RULE` for a default card), so label and frame read as one. A card without a border, or whose border matches its fill, has no visible edge apart from the fill; the label then becomes an outline in that color with a `CARD` fill, so it stays joined to the frame and stands apart from the fill. Images inherit their `borderColor`, or get `INVERSE` without one. The default `RULE` label is deliberately subtle. Text color follows the page-badge rule (white on `ACCENT`, as on number marks). A card passes its outline to the label, including rounded corners with `accentBar`; an image uses the active composer's default card outline (`sharp` gives square corners). Chapter- or content-dependent card shapes are represented by the composer's empty-card default.

A label on a parent without a border produces a build/lint warning (`build/warning`), but still renders. This applies to images without `borderColor` and cards whose `backgroundColor` is not `CARD` and have no `borderColor`. Default cards already have a `RULE` border. An intentional borderless label can record its reason in the page's `suppress` (`rule: "build/warning"`, with `match` narrowing to the element).

The three label forms have different costs: page `badges` describe the whole page and default to an outline without fill; element `badge` attaches one filled label automatically; `tag` has its own layout slot and accepts text styling and sizing. Element badges cannot be attached to other component types.

## Cards and numbers

### `card`

A heading with text, optionally led by an icon, number or logo. Repeated cards present items as peers. [cards.json](../examples/gallery/cards.json), centered choices: [choices.json](../examples/gallery/choices.json), corners: [corners.json](../examples/gallery/corners.json), edges: [edges.json](../examples/gallery/edges.json)

![cards](../examples/gallery/previews/cards.webp)

![choices](../examples/gallery/previews/choices.webp) ![corners](../examples/gallery/previews/corners.webp) ![edges](../examples/gallery/previews/edges.webp)

```json
{"type": "card", "icon": "tabler:database", "title": "取り込む", "text": "届いたままの形で残す"}
{"type": "card", "num": 2, "title": "整える", "text": "- 型をそろえる\n- 重複を外す"}
{"type": "card", "title": "今", "items": [{"title": "取り込み", "text": "手で回す"}, {"title": "確かめ", "text": "目で見る"}]}
```

Keys: `badge` ([element badge](#element-badge)), `title`, `text` (markup), `items` (`[{"title", "text"}, …]` instead of `text`), `icon` (Iconify name), `num`, `image` (logo; same as `image` `src`), `backgroundColor`, `borderColor`, `fontSize` (body pt, default 11), `titleFontSize` (pt), `itemPitch` (in from the top of one of the `items` to the top of the next), `numShape` (`ellipse`/`round-rectangle`, for the number), `align` (`left`/`center`), `valign` (`top`/`middle`), `shape` (`round-rectangle` default, `rectangle`, `pill`), `accentBar` (`{"side":"left","color":"ACCENT"}`; `side` is `left` or `top`, the bar is inside that side; omit `shape` for a square outline or set `"shape":"round-rectangle"` for a bar that follows the card’s corner arcs. A `pill` skips the bar with a warning). Cards side by side keep the same size; set `fontSize`/`titleFontSize` on all of them.

`align` and `valign` work on cards with an `icon`, `num` or `image`, or with a dark `backgroundColor` such as `INVERSE`. Do not combine `align: "center"` and `valign: "middle"`. `itemPitch` requires `items` with plain text and a light `backgroundColor` such as `CARD` or `PANEL`; it is not the `gap` between components.

One deck uses one corner radius: the theme's `cornerRadius` (in, default 0.1; `0` draws every rounded box square). It applies to `round-rectangle` and to filled boxes left without a `shape`, not to `pill`. Titled code windows clamp the radius to half the title-band height so the band and body share a smooth outline. Keep one `shape` among parts of the same level, such as cards in one row or nodes joined by arrows; an enclosure around them may take another shape.

### `stat`

One big number with its unit and what it counts. [stat.json](../examples/gallery/stat.json)

![stat](../examples/gallery/previews/stat.webp)

```json
{"type": "row", "items": [
  {"type": "stat", "value": "40", "unit": "%", "caption": "減った作業の時間"},
  {"type": "stat", "value": "3", "unit": "部署", "caption": "使っている部署", "backgroundColor": "PANEL"}]}
```

Keys: `value` (required, a string or a number), `unit` (half the size of the number), `caption` (what it counts), `subtitle`, `fontSize` (pt of the number), `color` (the number), `backgroundColor`, `borderColor`, `align` (`left`/`center`). Per-element override / composer target (normally omitted): `shape` (`rectangle`/`round-rectangle`).

## Lists and marks

### `list`

A vertical list led by numbers, icons or logos. [list.json](../examples/gallery/list.json)

![list](../examples/gallery/previews/list.webp)

```json
{"type": "list", "items": ["利用者数を数える", {"title": "見出しのある項目", "text": "本文は灰色の補足になる"}, {"icon": "tabler:database", "text": "アイコンも交ぜられる"}]}
{"type": "list", "icon": "tabler:circle-check", "items": ["同じアイコンは list に 1 回だけ書く"]}
```

Keys: `items` (required; markup strings or `{"text", "title", "icon", "num", "image"}`), `icon` (one mark for every item; numbers when left out), `start` (first number), `digits` (zero-pad, `2` gives `09`), `size` (`xsmall`/`small`/`medium`/`large`), `shape` (`ellipse`/`round-rectangle`), `gap` (in), `markColor` (the mark: the number circle, `ACCENT` by default, or the icon, the text color by default).

### `num`

A number mark on its own, for marking places in a diagram. On [dark.json](../examples/gallery/dark.json) and [diagram.json](../examples/gallery/diagram.json).

```json
{"type": "num", "num": "01", "size": "large", "shape": "round-rectangle"}
```

Keys: `num` (required), `size` (`xsmall` legend of arrow numbers, `small` mark in a diagram, `medium` default, `large`), `backgroundColor`, `shape` (`ellipse`/`round-rectangle`).

### `icon`

An Iconify icon on its own. On [diagram.json](../examples/gallery/diagram.json).

```json
{"type": "icon", "icon": "tabler:cloud", "size": 0.4}
```

Keys: `icon` (required, such as `tabler:cloud`), `size` (in), `color`. Keep to one icon set per deck.

## Tables and code

### `table`

A comparison table. [table.json](../examples/gallery/table.json), merged cells: [table_merge.json](../examples/gallery/table_merge.json)

![table and code](../examples/gallery/previews/table.webp) ![merged table](../examples/gallery/previews/table_merge.webp)

```json
{"type": "table", "columnRatios": [1, 2, 2], "headerColumn": true,
 "rows": [["", "今", "これから"],
          ["取り込み", "手で回す", {"text": "**毎朝の定時に回す**", "backgroundColor": "ACCENT_SOFT"}]]}
```

Keys: `rows` (required; cells are markup strings or `{"text", "colspan", "rowspan", "backgroundColor", "color", "align", "valign"}; `color` stops on a cell with a ground from its own `backgroundColor`, the table `backgroundColors` or the header rows`; leave out the cells a span covers, as in HTML), `columnRatios` (column ratios), `headerRows` (a non-negative integer; 0 disables headers, default 1), `headerColumn` (column 1 as a header, default `true`), `zebra`, `columnAlign` (per column), `valign`, `borders` (`rows` default, `grid`, `none`), `monoColumns` (1-based), `fontSize`, `rowHeight` (in, one value or one per row), `backgroundColors` (`[[row, col, color], …]`, `"all"` for a whole row or column).

### `code`

Code or a terminal session. Same page as `table` above.

```json
{"type": "code", "code": "cd slides\nkumu lint deck.json", "highlightLines": [2]}
{"type": "code", "title": "ターミナル", "code": "$ kumu --version\n0.1.0"}
```

Show a file or a JSON value instead of escaping it into a string:

```json
{"type": "code", "src": "examples/composer.ts", "lines": [5, 20], "title": "composer.ts"}
{"type": "code", "json": {"type": "row", "arrows": true, "items": [{"type": "card", "text": "- 型をそろえる"}]}}
```

Keys: exactly one of `code` (the code as is, no markup), `src` (a UTF-8 file, resolved from the folder of the page's JSON file like an image `src`), or `json` (any JSON value, shown with 2-space indent); `lines` (`[first, last]`, 1-based and inclusive, only with `src`; default the whole file), `highlightLines` (1-based lines in accent bold, counted from the first shown line), `fontSize`, `title` (draws a terminal window; lines starting with `$ ` are commands, others output). Per-element override / composer target (normally omitted): `shape` (`rectangle`/`round-rectangle`; applies to both the frame and title bar, keeping the window lights round).

kumu reads `src` each time it compiles the page. Editing it triggers a redraw in `live` and a rebuild of that page on the next `apply`. The final newline of the file is dropped.

## Charts and schedules

### `bars`

Bar charts. Vertical for time, `horizontal` for rankings and long names. [bars.json](../examples/gallery/bars.json), scale and ticks: [bars_max.json](../examples/gallery/bars_max.json), series and stacks: [series.json](../examples/gallery/series.json), line and target: [combo.json](../examples/gallery/combo.json)

Labels are fixed at 11pt. `h` changes the chart height and `fontSize` is invalid. An item cannot combine `tentative` with `highlight`. With multiple series, `unit` adds a Japanese label (`単位:`). The [English example](../examples/gallery/levels_en.json) puts (%) in the series names instead.

![bars](../examples/gallery/previews/bars.webp) ![bars max](../examples/gallery/previews/bars_max.webp)

![series](../examples/gallery/previews/series.webp) ![combo](../examples/gallery/previews/combo.webp)

```json
{"type": "bars", "items": [{"name": "2024", "value": 180}, {"name": "2025", "value": 120}, {"name": "2026", "value": 60, "highlight": true}], "unit": "分"}
{"type": "bars", "series": ["前年", "計画", "実績"], "unit": "千ドル",
 "items": [{"name": "Q1", "values": [237.9, 252.5, 258.1]}, {"name": "Q2", "values": [281.7, 289.4, 297.6]}]}
```

Keys: `items` (required; each `{"name", "value"}`, or `{"name", "values": [number per series]}` with `series`; an item may add `"highlight": true` (the rest turn gray) or `"tentative": true` (an estimate, drawn dashed; with `series`, a list of 1-based series numbers marks only those)), `unit`, `caption` (what the numbers are; leave out when the title says it), `max` (top of the scale, `100` for percentages), `ticks`, `horizontal`, `lineChart` (`{"values", "unit", "caption"}`, a line on its own scale, vertical bars only), `threshold` (`{"value", "label"}`, a target line on the bar scale), `series` (2–4 names; not with an item's `highlight`, `lineChart`, `horizontal`), `stacked` (stack the series).

### `gantt`

A schedule by month or quarter. [gantt.json](../examples/gallery/gantt.json), without notes, under a chart: [charts.json](../examples/gallery/charts.json)

![gantt](../examples/gallery/previews/gantt.webp) ![charts](../examples/gallery/previews/charts.webp)

```json
{"type": "gantt", "periods": ["10 月", "11 月", "12 月", "1 月"], "today": 2.5,
 "rows": [{"name": "データ基盤", "bars": [{"from": 1, "to": 2, "text": "設計", "status": "done"}, {"from": 3, "to": 3, "text": "移行", "status": "critical"}], "note": "権限は 11 月に決める"},
          {"name": "使い始め", "marks": [{"at": 4, "text": "開始"}]}]}
```

Keys: `periods` (required, column names), `rows` (required; each `{"name", "bars", "marks", "note"}`), `today` (position of today's line; `1` is the left edge of column 1, `1.5` its middle). Bars: `from`, `to` (columns, required), `text`, `status` (`plan` default, `tbd`, `done`, `critical`). Marks: `at`, `text` (both required). `to` includes the entire final period: a bar ending at `to: 2` ends at position `at: 3`, the next period boundary. Per-element override / composer target (normally omitted): `shape` (`rectangle`/`round-rectangle`; applies to bars, keeping milestone diamonds as diamonds).

## Layout

### `row`

Components side by side. `arrows: true` puts arrows between them (steps); `itemRatios` sets the ratios; `valign: "middle"` centers the last row in the space left below it ([choices.json](../examples/gallery/choices.json)).

```json
{"type": "row", "arrows": true, "itemRatios": [1, 1, 2], "items": [{"type": "card", "title": "1"}, {"type": "card", "title": "2"}, {"type": "card", "title": "3"}]}
```

With `arrows: true`, omit `gap` for the recommended 0.6 in. If cards feel crowded, [adjust card text sizes](visual-design.md#text-sizes). Each end reserves 0.08 in, so a 0.2 in gap leaves only 0.04 in for the entire arrow. Check theme CSS if the gap is still small.

Keys: `items` (required), `gap` (in), `itemRatios`, `arrows`, `valign` (`top`/`middle`).

### `stack`

Components top to bottom inside a `row` cell. Keys: `items` (required), `gap`.

When an arrow joins two items of the same stack (or of the page body), the default gap becomes 0.6 in, as for a row with `arrows: true`, so the vertical shaft stays visible. Omit `gap` to keep it.

### `grid`

Components in `columns` columns, wrapping to new rows ([dark.json](../examples/gallery/dark.json)). Keys: `items` (required), `columns` (required), `gap`.

### `group`

Use a group to move a boundary, its heading and its contents together in the JSON. The [proxy example](../examples/gallery/model_serving_proxy.json) nests Kubernetes inside the VPC. Moving Kubernetes moves the API server and proxy together. Aurora stays in the VPC. The group compiles to editable shapes, without a native Slides group.

```json
{"type": "group", "title": "Kubernetes", "icon": "logos:kubernetes", "w": 4, "h": 1.6, "items": [
  {"type": "card", "id": "api", "title": "API", "x": 0.2, "y": 0.6, "w": 3.6, "h": 0.8}]}
```

Keys: `items` and `h` (required), `title`, `icon`, `iconColor` (defaults to the text color for the effective background), `borderColor` (default `RULE`), `borderWidth`, `dash`, `backgroundColor`. Use the same coordinates as a frame, measured from the outer top left. Leave the first 0.5 in clear for the optional heading. IDs are unique across the page. Aim at the group ID to connect to its outline or a child ID to connect across boundaries.

### `frame`

A `frame` gives its children a local coordinate system. It draws nothing itself. In [diagram.json](../examples/gallery/diagram.json), a light `group` shows which systems are on the internal network. The arrows show where the data goes. The internal arrow lives inside the group. Arrows crossing its boundary live in the enclosing frame and refer to the same page-wide IDs.

![diagram](../examples/gallery/previews/diagram.webp)

```json
{"type": "frame", "h": 2.4, "items": [
  {"type": "group", "title": "社内ネットワーク", "x": 0, "y": 0, "w": 3, "h": 2.4, "backgroundColor": "PANEL", "items": [
    {"type": "tag", "id": "db", "text": "業務のデータベース", "x": 0.4, "y": 0.9, "w": 2.2, "h": 0.6, "backgroundColor": "CARD"}]},
  {"type": "tag", "id": "lake", "text": "データレイク", "x": 4.6, "y": 0.9, "w": 2.2, "h": 0.6, "backgroundColor": "INVERSE"},
  {"type": "tag", "id": "bi", "text": "画面と報告", "x": 8.6, "y": 0.2, "w": 2.2, "h": 0.6},
  {"type": "tag", "id": "ml", "text": "予測のモデル", "x": 8.6, "y": 1.6, "w": 2.2, "h": 0.6},
  {"type": "arrow", "from": "db", "to": "lake", "label": "毎晩", "color": "ACCENT"},
  {"type": "arrow", "from": "lake", "to": "bi", "route": "bent"},
  {"type": "arrow", "from": "lake", "to": "ml", "route": "bent", "dash": true}]}
```

Keys: `items` (required), `h` (required). Every child except `arrow` requires `x` and `y`, in inches from the frame's top left. Write `w` too, except on `icon` and `num`, whose sizes come from `size`. Arrows use `from`/`to` instead.

#### Complex architecture in a frame

A `frame` is a particularly good fit when a reader needs to see **what belongs where and what crosses those boundaries** at the same time. A `flow` derives columns from connections. A `frame` lets the boundaries determine the positions even when different paths run in opposite directions.

These editable Japanese examples use Model Serving and Lakebase to illustrate layout choices. Machine counts, table ownership and paths are illustrative.

**How does a request cross network boundaries?** Start with the [proxy diagram](../examples/gallery/previews/model_serving_proxy.webp) and [JSON](../examples/gallery/model_serving_proxy.json) for a proposed deployment. Draw the VPC and service boundaries first. Align the app, API server, proxy and inference endpoint along one row. Use opposite offsets for the solid request and dashed response. Keep the database lookup below its caller so it does not interrupt the main path. Use provider icons next to text labels so the boundaries are readable even without the icons. Match each arrow’s `num` to the two lists below. If you insert a step, check the second list’s `start` and trace the return path again. The topology is unverified.

![Lakebase compute, storage and read and write paths](../examples/gallery/previews/lakebase_architecture.webp)

**Where does a write become durable?** In the [architecture JSON](../examples/gallery/lakebase_architecture.json), the dashed `group` named `sk` contains the Safekeepers inside storage. The write from `pg4` ends on `sk`. Ending it on the first zone would suggest that one machine suffices. The page returning to `pg1` runs the other way. The two short lines at the right meet the same tall storage box at different heights, so they use `fromOffset` and `toOffset` to keep the two paths horizontal. The diagram and its key are separate frames in a `stack`. The key has its own origin and can move with the diagram.

| What the reader needs to work out | What stays fixed | What changes |
|---|---|---|
| [Which pages does a child branch store?](../examples/gallery/previews/lakebase_branches.webp) · [JSON](../examples/gallery/lakebase_branches.json) | A parent page and its child counterpart share an `x`. | Pages 3 and 6 have new versions in place of the dashed references. If page 5 changes, its child label and link change while the other columns stay put. |
| [Who writes each table?](../examples/gallery/previews/lakebase_tickets.webp) · [JSON](../examples/gallery/lakebase_tickets.json) | The columns identify systems. Each row follows one kind of data. | Customer attributes move toward the app. Ticket history moves toward the lakehouse. Collapsing the two paths into a double-headed arrow could imply that both sides update the same record. |

#### Related Lakebase layouts

- [Developer needs](../examples/gallery/previews/lakebase_developer.webp) · [JSON](../examples/gallery/lakebase_developer.json) — Keep the audience visible on the left. Stack three rows on the right, each pairing one obstacle with one response. A longer response expands its own row.
- [Four use cases](../examples/gallery/previews/lakebase_uses.webp) · [JSON](../examples/gallery/lakebase_uses.json) — Align titles, descriptions and examples across the four columns. Reuse their numbers in the scenario below. Keep selection caveats outside the numbered set.
- [Delivery handoff](../examples/gallery/previews/lakebase_handoff.webp) · [JSON](../examples/gallery/lakebase_handoff.json) — Point both connectors at the memo’s outer edge. The four fields describe its contents. The highlighted chevron below locates the handoff in the longer process.

#### From relationships to coordinates

**Which teams share each record?** In the [repair interviews](reading-examples.md#repair-intake), the call center belongs to both pairs, so two spans over a row work. A different question about the same teams brings in a third pair. The counter and the shop share an item description. Drawing a span between them in the original row would include the call center.

![Each pair of teams can see a different record](../examples/gallery/previews/pairs_en.webp)

[Japanese image](../examples/gallery/previews/pairs_ja.webp) · [Japanese JSON](../examples/gallery/pairs_ja.json) · [English JSON](../examples/gallery/pairs_en.json)

Each team appears once. Each pair has a side of the triangle. A field sits halfway between the teams that can see it. The top and left team centers are at `[6.065, 0.44]` and `[1.665, 4.24]`. Averaging gives `[3.865, 2.34]`. Subtracting half the field's width and height gives its top left, `x: 2.185` and `y: 1.84`. The ticket ID belongs to everyone, so it appears in the lead. Putting it on a side would narrow its scope.

The horizontal lines join IDs. Each sloping line stops at a panel edge and resumes on the far side. For example, the left side runs 4.4 in left for every 3.8 in down. At the bottom of the top panel, 0.4 in below its center, the line starts at `[6.065 − 0.4 × 4.4 / 3.8, 0.84]`, rounded to `[5.6, 0.84]` in the JSON. All lines have `"arrowhead": false` because access is shared. Moving or resizing a panel means recalculating explicit points. An endpoint specified by ID follows its component when the page is rebuilt.

**What still works offline?** At the venue below, the gate checks a local list. The office collects entries later if the connection fails. Keeping both ends of the check inside the venue makes the distinction visible. The two lines crossing the venue boundary carry different records in opposite directions.

![Ticket distribution, local checks and attendance reporting](../examples/gallery/previews/venue_en.webp)

[Japanese image](../examples/gallery/previews/venue_ja.webp) · [Japanese JSON](../examples/gallery/venue_ja.json) · [English JSON](../examples/gallery/venue_en.json)

- **Boundaries.** The built-in `page` body is 12.13 in wide. Here three widths of 3.03 leave two gaps of 1.52 for connections and labels. Sales and the organizer occupy separate regions in the first column. The office and venue each span both routes. A narrower layout changes this arithmetic.
- **Alignment.** The website and ticket register have different heights. They share a center line at `y = 1.25`. Their top edges are at `1.25 − 0.65 / 2` and `1.25 − 1.14 / 2`. Aligning the tops would tilt the connection.
- **Endpoints.** Two arrows into the same side of the register can look like one. The website connects to the left. The box office connects from `desk.right` to `tickets.bottom`, using the space below. Both ends here are filled text boxes. Explicit sides require a side on both IDs and determine the bend, so `route` is omitted. See [arrow](#arrow).

The frame keeps its height even if a label wraps. A child's right edge (`x + width`) and bottom edge (`y + height`) must fit the space the frame received. Moving the venue `group` carries both nodes and their internal connection. For a custom heading size, put a `text` child inside the group as in the venue example. After a change, the [rendered image](visual-review.md#reading-the-page) shows whether a caption still belongs to the right line and a route still ends inside the intended region.

## Diagrams

### `flow`

Boxes and arrows placed without coordinates. Write the boxes (`nodes`) and the arrows between them (`edges`). kumu works out the columns from the arrow directions ([flow.json](../examples/gallery/flow.json)). It handles branching, merging and return paths. A `row` with `arrows: true` draws a straight chain. A `frame` can instead place parts by site or arrange several paths around a shared destination.

![flow](../examples/gallery/previews/flow.webp)

```json
{"type": "flow",
 "nodes": [
  {"id": "src", "text": "deck.json<br>ページの JSON"},
  {"id": "k", "text": "kumu", "backgroundColor": "INVERSE"},
  {"id": "g", "text": "Google Slides", "backgroundColor": "ACCENT_SOFT"},
  {"id": "w", "text": "WebP の画像", "backgroundColor": "ACCENT_SOFT"}],
 "edges": [
  {"from": "src", "to": "k"},
  {"from": "k", "to": "g"},
  {"from": "k", "to": "w", "label": "確かめる"},
  {"from": "w", "to": "src", "label": "直す"}]}
```

- Columns: each node goes one column right of the furthest node that points to it. Nodes in the same column are stacked top to bottom, in the order you wrote them, and get the same width and height. Every column gets an equal share of the width, so lengthening one node's text never moves the others sideways.
- Arrows: an arrow between neighbouring columns is straight when both ends are centered on the same line, and bent otherwise. An arrow back to an earlier node (it closes a loop: follow the arrows in written order and you return to a node you came from) starts with a U underneath; an arrow that skips a column starts above. If stacked nodes obstruct the stems, kumu chooses the other side, or routes through the gaps between columns when both sides are blocked. Labels on outside routes default to the outside; an inward `labelSide` reserves extra clearance. For automatic edges, `labelSide: "top"` or `"bottom"` uses a horizontal segment; branches may route outside the node columns to provide it. Outside routes reserve bands based on their path and label bounds; routes that do not overlap horizontally can share the same height. Numbered `left`/`right` labels use a vertical segment. To choose the sides yourself, write `"id.side"` on both ends (`"w.right"`, `"src.left"`).
- Text: each line of a node (lines are split with `<br>`) must fit on one line in its column. Otherwise the build stops and names the node. Shorten the text, break it with `<br>`, or split the diagram into two `flow`s.
- Node ids share the page's id space. An `arrow` outside the `flow` can point at a node, but `edges` connect only the nodes of their own `flow`.
- On a merge or branch with an odd number of arrows, the middle arrow is straight and crosses the bends of the others. Put a `label` on an outer arrow, not the middle one.

Keys: `nodes` (required; each node takes `id` and `text` (both required) and the `tag` keys `fontSize`, `color`, `bold`, `align`, `mono`, `padding`, `backgroundColor`, `shape`), `edges` (required; each edge takes `from`, `to` (both required, a node `id` or `"id.side"`) and the `arrow` keys `color`, `arrowhead`, `dash`, `lineWidth`, `label`, `labelSide`, `num`). The layout decides the route, so `route`, `offset`, `fromOffset`, `toOffset` and `depth` are not accepted.

### `box`

Use a `box` for a standalone shape, such as a decorative rule. For a boundary that owns its contents, use [`group`](#group).

Keys: `backgroundColor`, `borderColor`, `dash`, `borderWidth` (pt), `shape` (same values as `text`).

### `arrow`

A line between two components with an `id`, or between points `[x, y]` in a `frame`. Straight and bent: [arrows.json](../examples/gallery/arrows.json), numbered steps: [arrow_steps.json](../examples/gallery/arrow_steps.json), U-shaped returns: [arrow_return.json](../examples/gallery/arrow_return.json)

![arrows](../examples/gallery/previews/arrows.webp)

![arrow steps](../examples/gallery/previews/arrow_steps.webp) ![arrow return](../examples/gallery/previews/arrow_return.webp)

```json
{"type": "arrow", "from": "split", "to": "right", "route": "bent", "color": "ACCENT"}
{"type": "arrow", "from": "app", "to": "srv", "offset": -0.2, "num": 1, "color": "INVERSE"}
{"type": "arrow", "from": "back.bottom", "to": "plan.bottom", "label": "前提が変わる → 構成案から"}
```

Keys: `from`, `to` (required; `"id"`, `"id.side"` with side `top`/`bottom`/`left`/`right`, or `[x, y]`), `color`, `arrowhead` (default `true`), `dash`, `lineWidth` (pt), `route` (`straight`/`bent`), `label` (markup), `labelSide`, `offset` (shift from the box center in inches, for two lines between the same boxes), `num` (number circle on the line; explain it in a `list` below with `size: "xsmall"` and the same `markColor`), `depth` (in, for U-shaped arrows whose ends are on the same-facing sides).

A numbered arrow searches its path for space clear of `group` and rectangular `box` borders, including the stroke. If a short crossing leaves no safe position, lint reports a `build/warning`. Increase the gap between nodes or move the boundary.

Use `fromOffset` and `toOffset` for independent shifts along the start and end edges, in inches from each midpoint. Positive moves right on top/bottom and down on left/right. Use two IDs and omit `offset`. Keep each shift smaller than half its edge length. Omitted ends retain their usual placement, including automatic spacing on U-turns. A shifted connector uses fixed line segments in Slides. Rebuild after moving the boxes in JSON.

For example, the [storage diagram](../examples/gallery/lakebase_architecture.json) connects a short Pageserver to a tall storage box with `"from": "ps", "to": "obj", "fromOffset": -0.19, "toOffset": -1.245`. Both endpoints land at the same height.

An explicit tiny gap is respected, but Google can draw an extremely short filled arrowhead pointing right even on an upward, downward or reversed connection. Local previews reproduce this fallback rather than promising a direction Google will not draw. Heed the short-arrow warning: increase the gap or reduce `lineWidth`. The default 0.6 in gap in a stack or body with connected items avoids this at the default line width.

### `image`

A picture or logo. In a body ([diagram.json](../examples/gallery/diagram.json)), in a page layout area ([image_left.json](../examples/gallery/image_left.json)), as a card or list mark (`image` key; [cards.json](../examples/gallery/cards.json), [list.json](../examples/gallery/list.json)).

```json
{"type": "image", "src": "assets/arch.png", "alt": "全体の構成図", "w": 6, "h": 3.5, "fit": "cover"}
```

Keys: `badge` ([element badge](#element-badge)), `src` (required; path relative to the page JSON, `asset:<path>` for a [shared image](../../kumu-core/references/shared-images.md), or `https://…` with `w` and `h`), `alt`, `fit` (`contain` default, `cover` fills and crops at the center), `borderColor` (optional role color; omitted means no border).

`borderColor` draws a rectangular outline, using the same line widths as cards (2 pt for `ACCENT`, otherwise 0.75 pt). With `contain` and readable local dimensions, it follows the visible image after fitting; `cover` uses the full frame. URL images and formats without readable dimensions use the allocated frame, as their badges do; downloading a URL image to a local file lets its border and badge follow the visible edges.

The image keeps its aspect ratio; it is never stretched. The size follows from what you write:

| Written | Result |
|---|---|
| `w` and `h` | The frame. `contain`: the whole image, its long side fitted to the frame, centered. `cover`: the frame filled, the overflow cut off evenly on both sides (the center stays; another part cannot be chosen, so crop the file itself for that) |
| `w` only | `h` from the image's ratio |
| `h` only | The frame is the available width × `h`; the image is fitted inside it and centered (`contain`) |
| Neither, in the body | The body width, `h` from the ratio |
| Neither, in `areas` | The whole area (use `fit: "cover"` to fill it) |

When positive height remains in the body, its last image without `h` is capped to that remaining height. This also applies when only `w` is written; with `contain`, the visible image becomes narrower to keep its aspect ratio. If earlier content has filled the body, the image keeps its inferred height and produces an overflow warning; move content to another slide.

Local files can be PNG, JPEG, GIF or SVG. For `https://` images the ratio is unknown: write `w` and `h`, and `cover` is drawn locally with the overflow cut but without exact crop values. Card and list marks (`image` key) are drawn at a fixed square size.

SVG sizing does not expand custom DTD entities: a reference in the root opening tag, including namespace metadata such as `xmlns:i="&ns_ai;"`, makes its dimensions unreadable even with a literal `viewBox`. Replace the reference with its declared literal value (for example, `xmlns:i="http://ns.adobe.com/AdobeIllustrator/10.0/"`) to restore automatic height and fitted border/badge placement. Writing `h` instead allows placement, but the border and badge use the allocated frame while the ratio remains unreadable.

## Element files

A file with `"kind": "element"` holds one element (one component written as JSON), to render it alone while trying it out. [element.json](../examples/gallery/element.json)

```json
{"apiVersion": "slides/v1", "kind": "element", "type": "card", "icon": "tabler:database", "title": "部品 1 つ", "text": "要素だけを確かめる", "w": 4}
```

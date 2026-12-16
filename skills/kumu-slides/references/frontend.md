# Showing decks in a web page or app

The npm package `@mats16/kumu` also has a frontend library. It draws the same SVG as `kumu render` and `kumu html`, so a page or app can show a deck without the CLI. Write and check the JSON with the CLI first (lint and the WebP images, as in SKILL.md); the library has no lint.

## Contents

- Entry points
- Resolve text before encoding Google requests (Node)
- Show a deck compiled ahead of time (lightest)
- Compile JSON in the browser
- Images
- Embed a read-only view
- Viewer and renderer
- Fonts and CSP

## Entry points

This reference targets the upcoming release. Use the install and CDN examples below after that release is published.

| Import | Exports | Use when |
|---|---|---|
| `@mats16/kumu/viewer` | `mountViewer`, `mountDocumentViewer`, `mountCanvasViewer`, `createRenderer` | Display prepared pages or boards in a browser or WebView without loading a compiler or connecting to Live |
| `@mats16/kumu/viewer.css` | Styles for all three views | Load once to style controls and size each view to its container |
| `@mats16/kumu/compile` | `compileDeck`, `defineComposer`, composer types (`Composer`, `PageChrome`, and others) | Compiling page JSON in the browser (an editor, a preview while typing). About 190 KB minified |
| `@mats16/kumu` (Node 24 or later) | `compileDeck`, `resolveDeckFonts`, `htmlSlides`, `createRenderer`, `renderImages`, `encodeGoogleSlides`, and the rest | Compiling on a server or at build time; it reads files from disk |

On a server, `await htmlSlides("deck.json", { copyright: "…" })` (`@mats16/kumu`) returns the contents of one self-contained `index.html`, the same as `kumu html`: fonts, images and lint results embedded. For HTML slides, pass the path to the HTML file or its JSON manifest, including when supplying virtual files in `files`. For JSON slides, it also takes the JSON value itself; paths inside it and `assetsDirs` then resolve from the current directory. Default fonts and Iconify PNGs use `cache/fonts` and `cache/icons` under `KUMU_HOME` (default `~/.kumu`). `fontsDir` and `iconsDir` override those paths; `iconsDir: null` disables icon caching. These defaults are resolved on each call. Other remote images are fetched each time.

Since 0.3.2, `compileDeck` and `htmlSlides` accept `logWarnings: false` to collect build warnings without also printing them to stderr. Warnings stay in the compiled `diagnostics`. The default is `true`.

Custom `VirtualFS` adapters must provide `realpath(path): string` alongside lexical `resolve`. It returns the physical path of an existing host input, or its normalized virtual path for an in-memory input. The supplied memory and overlay adapters implement it; overlay files retain their virtual locations. Docs compilation uses it to resolve dependencies from the manifest's physical folder, including when the manifest is opened through a symlink.

Internal page links are validated after all pages are compiled, so forward links work. A missing target returns `scene: null` with an error in `diagnostics` pointing to the source JSON, for browser and Node compilation alike.

Install it in the app with `npm install @mats16/kumu` (or `bun add @mats16/kumu`). Without a bundler, import from a CDN such as `https://esm.sh/@mats16/kumu/viewer`, pinned to the version you checked the deck with (`https://esm.sh/@mats16/kumu@<version>/viewer`), and load the CSS from the same version (`https://cdn.jsdelivr.net/npm/@mats16/kumu@<version>/viewer.css`). With a bundler that handles CSS, `import "@mats16/kumu/viewer.css"` once.

## Resolve text before encoding Google requests (Node)

`compileDeck` returns `SceneDeck<"estimated">`. `resolveDeckFonts(cacheDir, scene)` fetches the required fonts into the specified cache directory and returns `{ fonts, resolved }`; `resolved` is a `SceneDeck<"resolved">` with final text lines. `encodeGoogleSlides` takes that resolved scene and returns requests and asset references. This step does not write to Google.

`fromGooglePresentation(presentation)` converts saved `presentations.get` JSON into an estimated scene for the same renderer. It includes inherited backgrounds and background images, skips placeholders without their own transform, and uses the deck font for text that omits a font family. An explicit image `crop` keeps Google's image frame even when all offsets are zero; omitting `crop` uses the normal image fit.

Imported picture backgrounds can be encoded as native Google page backgrounds. The encoder uses the first image in `backgroundNodes` when it fills the page at `(0, 0)` and has an explicit all-zero `crop`, no transform, no alt text, no line connections, and no separate solid page background. This preserves the stretch without creating an image element or changing the scene format.

Some imported scene properties can be rendered locally but cannot be written through Google Slides API. Outside that page-background case, `encodeGoogleSlides` throws `KumuError` before returning requests for images with an explicit `crop` (including empty or all-zero offsets, which keep the image stretched into its frame), tables with a transform other than translation, or tables inside groups with multiple children. Google's image crop properties are read-only, and creating an image element preserves its source aspect ratio. To encode these scenes, apply the crop or stretch to the source image first and remove its `crop`, use row/column sizes and translation for a table, or replace the transformed table with an image. Move native tables out of groups with multiple children. A single-child scene group collapses into its child: identity and translation wrappers around tables are accepted, while any nontranslation transform forwarded to the table is rejected.

```js
import { compileDeck, resolveDeckFonts, encodeGoogleSlides } from "@mats16/kumu";

const { scene, diagnostics } = await compileDeck("deck.json", { copyright: "…" });
if (!scene) throw new Error(JSON.stringify(diagnostics));
const { resolved } = await resolveDeckFonts(".cache/kumu-fonts", scene);
const encoded = encodeGoogleSlides(resolved);
```

## Show a deck compiled ahead of time (lightest)

Compile once on Node and save the result as JSON. The page then loads only `/viewer`.

```js
// build.mjs (node build.mjs)
import { writeFileSync } from "node:fs";
import { compileDeck } from "@mats16/kumu";

const c = await compileDeck("deck.json", { copyright: "© 2026 Example, Inc. All rights reserved." });
if (!c.scene) throw new Error(c.diagnostics.map((d) => d.message).join("\n"));
writeFileSync("deck.scene.json", JSON.stringify(c.scene));
```

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@mats16/kumu/viewer.css">
<div style="height: 100vh"><div id="deck"></div></div>
<script type="module">
  import { mountViewer } from "https://esm.sh/@mats16/kumu/viewer";
  const scene = await (await fetch("deck.scene.json")).json();
  mountViewer(document.getElementById("deck"), { deck: scene });
</script>
```

`mountViewer` fills its parent, so give the parent a height. The saved JSON is a `SceneDeck` with `format: "kumu-scene/1"`; a viewer from another version stops with an error that says to compile again with matching versions instead of drawing it wrongly. Save and serve the scene from the same version as the viewer.

## Compile JSON in the browser

An inline `theme` also works when passing the deck object directly: `compileDeck({ apiVersion: "slides/v1", kind: "deck", name: "Example", theme: { colors: { ACCENT: "E4002B" } }, pages: ["p.json"] }, { copyright: "© Example", files: { "p.json": pageJson } })`. No separate theme file or search folder is needed.

In the browser, `compileDeck` reads only what is in `files` (page JSON, local images, theme files and the images they use, assets); relative paths resolve from `/`. Compile options include `author`, `copyright`, `company`, `themeDirs`, `assetsDirs`, and mutually exclusive `theme` (inline object), `themeName` (name), or `themeFile` (file path). For example, `author: { name: "Aki Tanaka", role: "Architect", company: "Example" }` supplies the cover defaults. The `company` option overrides `author.company`, and the theme's `company` takes precedence over both. A cover's `speaker` object replaces the entire byline, including the company, for that slide. If `copyright` is omitted, the deck's company supplies `© 2026 {company} All rights reserved.`. A supplied API selection overrides the deck selection as a whole; deck.json uses `theme`, `theme_name`, or `theme_file`, also mutually exclusive. Relative `themeDirs` resolve from `fs.cwd()` (default `/`). A path in deck.json resolves from that deck file; an inline theme accepts the external theme keys without `apiVersion`, `kind`, `$schema`. An inline theme in a deck passed as a value resolves images from `fs.cwd()`.

Both `compileDeck` and `compileCanvas` accept a synchronous `onReference(kind, base, src)` callback. It runs before resolving each code file or image after composer expansion. The arguments are `"code"` or `"image"`, the base directory (possibly `null`), and the source string. Throw to reject a reference. The callback can run more than once for the same input. Deck, theme and page file loading and code executed by the composer itself are outside its scope.

The `composer` option accepts a built-in name (`"default"` or `"sharp"`) or a `Composer` object, on both browser and Node entries: `compileDeck(input, { copyright: "…", composer: "sharp", files })`. For a custom composer, import its module in the app and pass the exported object; a CLI module path such as `"./composer.ts"` is not an API value. `deck.json` cannot select or load executable modules. Use the same composer on every compile, including updates. Authoring a module: [kumu-slides-composers](../../kumu-slides-composers/SKILL.md).

```ts
import { compileDeck } from "@mats16/kumu/compile";
import { createRenderer, mountViewer } from "@mats16/kumu/viewer";

const files = {
  "deck.json": JSON.stringify({ apiVersion: "slides/v1", kind: "deck", name: "例", theme: { colors: { ACCENT: "E4002B" } }, pages: ["01-cover.json"] }),
  "01-cover.json": JSON.stringify({ apiVersion: "slides/v1", kind: "page", type: "cover", kicker: "勉強会", title: "データ基盤の見直し" }),
  "assets/logo.png": logoBytes, // Uint8Array
};
const c = await compileDeck("deck.json", { copyright: "© 2026 Example, Inc.", files });
if (!c.scene) {
  showErrors(c.diagnostics); // build/spec-error: the JSON is wrong. compileDeck returns them instead of throwing
  throw new Error("デッキを組めませんでした");
}

const renderer = createRenderer({ resolveImage: (ref) => (ref.startsWith("https://") ? ref : null) }); // local images: see "Images"
const viewer = mountViewer(root, { deck: c.scene, diagnostics: c.diagnostics }, { renderer, onDiagnostics: (page, ds) => showErrors(ds) });

// After an edit, compile again and hand over the result. Pages whose content did not change are not redrawn
const next = await compileDeck("deck.json", { copyright: "© 2026 Example, Inc.", files: editedFiles });
if (next.scene) viewer.update({ deck: next.scene, diagnostics: next.diagnostics });
else showErrors(next.diagnostics);
```

- `compileDeck` also takes the JSON value itself (a page, a list of pages, or a deck) instead of a path.
- Each diagnostic has `rule`, `severity`, `message`, `page`, and, when known, `file` and `path` (a JSON Pointer into that file), so an editor can point at the place to fix.
- Element IDs are given per page (`p3`, `p3_1`, …). Each page and element in the scene has `origin` (`file` and `pointer`, a JSON Pointer), and the SVG carries `data-kumu-id`, `data-kumu-path` and `data-kumu-file`. A spotlight caption has its own `origin.file` and `data-kumu-file`, since its `/text` belongs to the spotlight input; the repeated content belongs to the base file. Resolve the file from the nearest ancestor carrying `data-kumu-file`; an empty value means inline JSON and stops file inheritance. Editing one page does not change the IDs or SVG of the others.
- Line breaks can differ by one word at the edge from the CLI, because the browser measures its own fonts. Check the final look with `kumu render` or `kumu html`.

## Images

Every image, icons included, is drawn through `resolveImage`. Without it, or when it returns `null`, the image is drawn as a dashed box and the renderer warns. Without a `renderer`, the viewer resolves images from the input's `images` (reference → `data:` or `https:` URL, the same map `kumu html` embeds) and rebuilds its renderer when `update` brings a different map; a `renderer` you pass is kept as it is, so change what its `resolveImage` returns and pass a new renderer if the bytes behind a reference change. Local images stay as their paths in the compiled deck (absolute paths when compiled on Node, paths from `/` in the browser), so serve the files and map each path to a URL. URL images and icons (`https://…`) can be returned as they are.

```js
import { createRenderer, mountViewer } from "https://esm.sh/@mats16/kumu/viewer";

const urls = { "/assets/logo.png": "/assets/logo.png" };
const renderer = createRenderer({ resolveImage: (ref) => (ref.startsWith("https://") ? ref : urls[ref] ?? null) });
mountViewer(document.getElementById("deck"), { deck: scene }, { renderer });
```

Icons (`icon`, and the `icon` of `card` and `list`) are drawn by `resolveIcon(name, color)` first: it gets the Iconify name (`tabler:cloud`) and the color as six uppercase hex digits (`303F47`). Serve icons this way when the page cannot reach the network (a webview, offline use). Returning `null` (or passing no `resolveIcon`) hands the PNG URL Google loads to `resolveImage`; the form of that URL can change, so do not parse it.

```js
const renderer = createRenderer({
  resolveIcon: (name, color) => bundledIconUrl(name, color) ?? null, // e.g. a data: SVG built from a bundled Iconify set; allow it in img-src
  resolveImage: (ref) => urls[ref] ?? null,
});
```

For example, an app can bundle `@iconify-json/tabler` and return a data URL for its icons. Allow `data:` in the CSP's `img-src`:

```js
import { icons } from "@iconify-json/tabler";
const renderer = createRenderer({
  resolveIcon: (name, color) => {
    const [prefix, id] = name.split(":"), body = prefix === "tabler" && icons.icons[id]?.body;
    if (!body) return null;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${icons.width ?? 24} ${icons.height ?? 24}" color="#${color}">${body}</svg>`;
    return `data:image/svg+xml,${encodeURIComponent(svg)}`;
  },
  resolveImage: (ref) => imageUrls[ref] ?? null,
});
```

## Embed a read-only view

A server or native app can supply the prepared JSON directly. The browser needs only the viewer and its stylesheet. Each mount takes a dedicated, empty element with a height. It opens no Live session and has no chat, settings or source editing. The host controls how the JSON arrives and when it changes.

For static hosting or an app that copies assets, take `viewer.js` and `viewer.css` from the same `node_modules/@mats16/kumu` directory. Link the stylesheet and import the JavaScript as an ES module from a URL the host allows. The module has no sibling JS files to copy. You still supply the scene, fonts and images. With a bundler, use the package imports below.

```ts
import "@mats16/kumu/viewer.css";
import {
  mountViewer, mountDocumentViewer, mountCanvasViewer,
  type ViewerInput, type CanvasInput,
} from "@mats16/kumu/viewer";

export function showSlides(root: HTMLElement, input: ViewerInput) {
  return mountViewer(root, input, { syncHash: false, autoFocus: false });
}

export function showDocument(root: HTMLElement, input: ViewerInput) {
  return mountDocumentViewer(root, input);
}

export function showBoard(root: HTMLElement, input: CanvasInput) {
  return mountCanvasViewer(root, input, { webFonts: false });
}
```

Canvas and Documents accept `{ hideLogo: true }` as the third argument to hide the kumu wordmark while showing the format icon and name at the top left. The slide viewer has no wordmark or title bar.

- Slides normally read and update the URL fragment and focus the viewer on mount. The two options above leave both to the host. With `syncHash: false`, page links move only the viewer that contains them. This keeps multiple viewers independent and leaves a WebView's route intact.
- Documents show a vertical stack of pages, a heading outline (or page list), zoom controls and diagnostics. `mountDocumentViewer` takes the same paginated `ViewerInput` as slides and accepts `{ renderer?, syncHash?, hideLogo? }`. Hash synchronization defaults to false. The document input is the JSON in `#kumu-data` of a matching `kumu html doc.json` export. It contains a paginated scene. Raw Markdown and `doc.json` still need compilation.
- Canvas takes `{ canvas, images? }`. See [Canvas](../../kumu-canvas/SKILL.md) for compilation and viewport controls.
- Call `view.update(nextInput)` with a complete replacement and `view.destroy()` before reusing the same root. Remove any host listeners you registered yourself.
- To keep the view offline, package the JS and CSS locally, supply images as data URLs, provide the fonts with `@font-face` and set `webFonts: false` on the slides or document input, or in Canvas options. Exported page JSON with `webFonts: false` relies on the font rules in the exported HTML. Copying the JSON alone leaves those fonts behind.

## Viewer and renderer

`mountViewer(root, input, options)` builds the same viewer as `kumu html`: page controls at the bottom left, keys (← → Home End, N notes, L laser, Shift+L pen, E erase, C checks, F full screen, Esc stops the laser or pen), swipes and side taps, and `#p12` in the URL. `input` is the JSON `kumu html` embeds and `kumu live` sends: `{ deck, images?, diagnostics?, suppressed?, webFonts? }` (`deck` is the `SceneDeck`; `images` maps references to URLs; `diagnostics` and `suppressed` fill the checks panel; `webFonts: false` uses only the page's `@font-face`). Options: `renderer`, `start` (page index from 0), `onDiagnostics(page, ds)` (what drawing found: `layout/render-warning`, `layout/font-missing`, `layout/width-drift`; `page` counts from 1), `onPage(index, count)` (the shown page, counted from 0 like `start` and `viewer.page`, and the page count; called once while mounting and again only when either changes, after keys, swipes, taps, `show`, `#p12` and `update`; `count` 0 means the deck has no pages). It returns `{ show(i), next(), prev(), update(input), page, destroy() }`; `update` replaces the whole input, so pass the diagnostics again.

Full screen is available only where the page may go full screen; otherwise the menu has no 全画面 and F does nothing. A WKWebView needs `WKPreferences.isElementFullscreenEnabled = true`. Same-origin iframes inherit access when the parent policy permits it. For cross-origin iframes, hosts can delegate fullscreen with `allow="fullscreen"`, subject to the ancestor permissions policy.

To draw pages yourself without the viewer, use the renderer directly. Wait for `ready` first; drawing before the fonts load decides lines from estimated widths and says so in `warnings`.

```ts
const renderer = createRenderer();
await renderer.ready(scene);
for (let i = 0; i < renderer.pageCount(scene); i++) {
  const { svg, notes, warnings } = renderer.renderPage(scene, i);
}
```

`createRenderer` options: `resolveImage`, `resolveIcon`, `webFonts`.

## Fonts and CSP

- The page needs no font `<link>`: the library loads the deck's fonts from Google Fonts, sending only family and weight. Pages are shown only after the fonts are ready.
- To serve fonts yourself, write `@font-face` for them and pass `createRenderer({ webFonts: false })`, or pass a URL that answers like Google Fonts' css2 (`webFonts: "https://fonts.example.com/css2"`).
- A font that cannot be loaded is reported to `onDiagnostics` as `layout/font-missing`, with the reason and the fix.
- The viewer works under a strict CSP (`script-src 'self'`): it uses no `eval` and no inline handlers. Its look comes from `viewer.css`, a file you load, so `style-src` needs no `'unsafe-inline'`; positions and sizes that change while it runs are set through `element.style`, which CSP does not block. Its classes start with `kumu-`; to change the look, override the `kumu-viewer-*`, `kumu-docs-*` and `kumu-canvas-*` rules after loading it. Allow `fonts.googleapis.com` in `style-src` and `fonts.gstatic.com` in `font-src` (or serve fonts yourself as above), and the image URLs `resolveImage` and `resolveIcon` return in `img-src`.

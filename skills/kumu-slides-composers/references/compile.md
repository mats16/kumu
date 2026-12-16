# Compile a deck in an application

The following examples use the library data model. For HTML decks see the [viewer guide](../../kumu-slides/references/frontend.md).

## Resolve text before encoding Google requests (Node)

`compileDeck` returns a `Promise<CompileResult>`. Await it to read `scene` and `diagnostics`. On success, `scene` is a `SceneDeck<"estimated">`. If compilation fails, `scene` is `null` and the diagnostics explain why. `resolveDeckFonts(cacheDir, scene)` fetches the required fonts into the specified cache directory and returns `{ fonts, resolved }`; `resolved` is a `SceneDeck<"resolved">` with final text lines. `encodeGoogleSlides` takes that resolved scene and returns requests and asset references. This step does not write to Google.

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

## Compiler options

Pass the defaults to `await compileDeck(input, options)` in the host application. The library does not load CLI settings or environment variables. For example, `assetsDirs: ["/assets"]` resolves `asset:acme/logo.png` from `/assets/acme/logo.png`.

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
- Browser font measurements can change a line break. Check the final result in the host viewer. Use the Node `htmlSlides` API to export a standalone viewer.

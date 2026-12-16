# Shared images for Slides, Canvas and Docs

The three CLI formats share one folder of reusable inputs. It lives at `~/.kumu/assets` or, with `KUMU_HOME` set, `$KUMU_HOME/assets`. Canvas and Docs look up files there automatically. Copy images for HTML slides into the deck directory. Giving it a remote URL does not save a copy there.

## Find or save an image

1. Search the files in that folder by brand, product or subject. `kumu search` indexes authored text and ledgers, so it cannot find standalone image files. Open likely matches and check the artwork, version, resolution and permitted use. Look for a [reusable copy](#reference-the-same-file) before downloading or converting anything.
2. If nothing matches, save the external image there, creating directories as needed. Follow the existing organization. A useful default is `<source>/<descriptive-name>.<ext>`, such as `acme/logo-color.png` and `acme/logo-white.png`. Open the download to verify the file before referencing it.
3. Keep existing paths stable. Overwriting, renaming or moving an image affects every material that uses it. Give a different version or crop a distinct name.

A note beside the file (for example, `logo-color.png.source.md`) can preserve the source page and any required credit for later reuse. If the image supports a claim, cite the original source in the [ledger](ledger.md). Omit credentials and temporary signed URLs. A local copy does not grant reuse rights. Keep restricted project material within its permitted scope.

## Reference the same file

For reuse across the three formats, choose **PNG or JPEG** with a matching extension and a relative path free of whitespace and `)` in every folder and file name. Docs Markdown requires that path syntax. A WebP can pass a size check and still disappear from rendered output.

Reuse a matching file in place. Otherwise keep the original and make one reusable copy at an unused path. For example, copy `Acme Inc/Logo (1).png` or convert `acme/logo.webp` to `acme/logo-color.png`. Check that the intended image appears in the rendered output.

For `~/.kumu/assets/acme/logo-color.png`, use the format-specific path below. No `--assets` flag is needed.

| Input | Example |
|---|---|
| HTML slide | Copy the file beside the source, then use `<img src="logo-color.png" alt="Acme logo" style="position:absolute;left:64px;top:80px;width:160px;height:80px">` |
| Canvas node | `{"id":"logo","type":"image","src":"asset:acme/logo-color.png","alt":"Acme logo","w":2}` |
| Docs Markdown | `![Acme logo](acme/logo-color.png)` |
| Docs cover in `doc.md` | `"logo":"acme/logo-color.png"` inside `cover` |

Canvas also uses `asset:` for a card's `image`. Docs takes a plain path and checks beside the Markdown file (or `doc.md` for the cover) first. Canvas and Docs then search `--assets` directories in order, followed by `KUMU_ASSETS`, then the shared folder. The first match wins. Check for a same-named file earlier in that order if the wrong image appears.

Sharing only the source files leaves out the shared images. For a self-contained handoff or a [Docs template](../../kumu-docs/references/document.md#templates), copy the needed files into the project and use source-relative paths. Use `data-icon` on HTML images and `icon` in Canvas. Rendered previews and Google thumbnails are outputs, separate from these inputs.

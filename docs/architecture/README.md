# How kumu works

[deck.json](deck.json) explains how to write slide JSON, check lint findings and images, and build Google Slides. The second half follows the SceneDeck from composition and layout through local rendering and Google encoding, including the measurements behind SVG parity. It covers adding components with a composer and the roles of the theme, composer, layout, renderer and encoder.

On pages 6, 8 and 9, the element on the right illustrates the JSON on the left. Keep the two in sync.

## Check locally

Run from the repository root using the Bun version in `.bun-version`. The first run downloads fonts and icons.

```sh
bun install --frozen-lockfile
bun packages/cli/src/slides.ts lint docs/architecture/deck.json --copyright "© 2026 mats16"
bun packages/cli/src/slides.ts html docs/architecture/deck.json --copyright "© 2026 mats16" --out _site
perl -pi -e 's/^<html lang="ja">/<html lang="en">/' _site/index.html
```

The last command sets the language of this deck and its viewer controls to English, as the Pages workflow does. Open `_site/index.html` in a browser. The embedded fonts and images work offline.

## Publish to GitHub Pages

1. Set **Settings → Pages → Build and deployment → Source** to **GitHub Actions** once. The workflow cannot enable Pages.
2. Merge into `main`. The [Pages workflow](../../.github/workflows/pages.yml) checks the deck, builds the HTML and publishes it on changes to the deck, `packages/`, the workflow, the root `package.json`, `bun.lock` or `.bun-version`. For a manual build, select **Actions → Pages → Run workflow**.
3. When the `deploy` job succeeds, open the URL in the `github-pages` environment and check slide navigation.

The public URL is <https://mats16.github.io/kumu/>. Lint errors block publication. Warnings, including `layout/arrow-mid` on page 23 where the boxes have different heights, remain visible in the build log.

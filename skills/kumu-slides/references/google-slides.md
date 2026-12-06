# Publishing to Google Slides

Build a finished deck.json into Google Slides and check the pages Google draws. This is a separate task from building the slides (JSON, lint, WebP; see [SKILL.md](../SKILL.md)). Do it only when the user asks.

Checklist before starting (copy it):

```
- [ ] lint reports 0 errors, and every local WebP page has been reviewed
- [ ] Got answers to "Confirm with the user first" below
- [ ] Built with new or build
- [ ] Fetched Google's images and looked at every page
```

## Contents

- Confirm with the user first
- Authentication
- Template (once)
- First build (new)
- Rebuilding after changes (plan, build)
- Forced rebuilds
- Fetching and checking Google's images
- When it stops

## Confirm with the user first

This creates files in Drive and rewrites decks. Ask the following and wait for answers before running anything.

- The Drive folder to put it in (URL or ID)
- The deck name (`YYYYMMDD_name`; it stops if the name does not start with a date)
- The copyright notice (`--copyright`) and the company name shown at the bottom left of the cover (`--company`; omit if none)
- The template to use (if there is none, whether you may create one as in "Template" below)

When updating an existing deck with `build`, also confirm which deck will be rewritten.

Keep the copyright and company values used for local review throughout publishing and rebuilding. For a company-branded cover, set `export KUMU_COMPANY="<company name>"` in the shell used for every command below, or repeat `--company "<company name>"` on each compiling command. The company name is not recovered from the existing deck when the option is omitted.

## Authentication

Credentials are looked up in this order:

1. The `GOOGLE_OAUTH_ACCESS_TOKEN` environment variable (also the way to pass a service account token)
2. The authorized_user credentials that `GOOGLE_APPLICATION_CREDENTIALS` points to
3. gcloud ADC (`~/.config/gcloud/application_default_credentials.json`)

If there is no ADC, ask the user to run the following once (it needs a browser login, so do not run it for them).

```sh
gcloud auth application-default login --scopes="https://www.googleapis.com/auth/drive,https://www.googleapis.com/auth/presentations,https://www.googleapis.com/auth/documents,https://www.googleapis.com/auth/cloud-platform"
```

If Drive returns 403, pass a quota project (`GOOGLE_CLOUD_QUOTA_PROJECT=<project>`, or `quota_project_id` in the ADC file).

## Template (once)

`new` copies a template deck and builds into the copy. A template is a Google Slides deck holding the theme's colors, fonts, and cover and divider layouts. Create one per theme, note its ID, and reuse it.

```sh
# From a built-in theme (navy, white, blue). Created under <folder>/Themes
kumu template white --from-base --folder <Drive folder> --copyright "…"
# → {"presentationId": "…", "url": "https://docs.google.com/presentation/d/…/edit", …}
```

Match `theme` in `deck.json` to the template's theme (otherwise it stops with `deck.json の theme は … だが、デッキのテーマは …`).

To use a company template already prepared for kumu, use its matching theme and any theme files supplied by its owner. Save it for local review:

```sh
kumu template audit <prepared company template URL>    # inspect layouts and check the 13.333 × 7.5 in page size
kumu template save <prepared company template URL> --out tpl  # save cover and divider decorations for local rendering
kumu render deck.json --template tpl --copyright "…" --out render
```

When the owner supplies a custom theme file, pass `--theme-file <file>` to every compiling command, including local review, `new`, `plan`, `build`, and `compare`. Converting an arbitrary company deck requires a custom theme that declares the layouts to retain; use a built-in template or obtain a prepared company template for this workflow.

If the template has several cover or divider patterns, pick one with the page's `variant` (from 1). The numbers are shown on the template's sample pages.

## First build (new)

```sh
kumu new <template URL or ID> <Drive folder> 20261204_データ基盤の見直し deck.json --copyright "…" [--company "…"] [--assets <folder>]
```

- Local images are uploaded through temporary files in Drive, which are deleted when the build finishes.
- If the build fails, the copy it created is moved to the trash before it stops.
- Make the URL (`https://docs.google.com/presentation/d/<ID>/edit`) from `presentationId` in the output and give it to the user.

## Rebuilding after changes (plan, build)

```sh
kumu plan <deck> deck.json --copyright "…"     # writes nothing; shows what would be rebuilt
kumu build <deck> deck.json --copyright "…"    # apply the reviewed full-deck plan

kumu plan <deck> deck.json 03-numbers.json --copyright "…"   # preview this targeted build
kumu build <deck> deck.json 03-numbers.json --copyright "…"  # apply the same selection
```

- In the `plan` output, `rebuild` lists pages to rebuild, `kept` is the number of pages left as they are, `remove` the number of pages to delete, and `notes` the pages whose notes change. If `screen` lists reasons (edited on screen, unresolved comments), `build` will stop (see "When it stops").
- Before an ordinary `build` without `--force`, run `plan` with the same page arguments and compilation settings. Check both `rebuild` and `remove`; if either exceeds the intended scope, tell the user and resolve it before writing.
- Replacing a page can also rebuild other pages that link to it, including unselected pages and chains of linking pages, because those links need the replacement page's ID. The filenames passed to a targeted build are not an exact limit on the pages replaced.
- For an ordinary build, only pages actually kept by the plan retain their IDs. Rebuilt pages get replacement IDs and their speaker notes come from the JSON. Changing only `authorNotes` does not itself rebuild a page.

## Forced rebuilds

`plan` always previews an ordinary build, even if passed `--force`. It does not establish which slides a forced build will retain, replace or delete. For consent, treat `build --force` as an operation on the entire presentation, even when page files are passed.

Before asking for consent:

1. Inspect the complete existing deck and current JSON, including full comment threads. Show the target URL, source deck and proposed command, and an inventory of existing slides by title and position or ID. Explicitly name slides that will be deleted because they have no matching source, including Google-editor additions and pages removed from `deck.json`, even outside the file selection. Preserve any needed content in the JSON or a separate deck first. If a slide's mapping is uncertain, disclose that it may be deleted; do not promise to retain it.
2. Explain that a full-deck force replaces every slide, and a targeted force can replace or delete slides outside the selection. Replaced slides get new IDs and speaker notes from the JSON; manual edits and comment anchors on replaced or deleted slides are lost. Force bypasses the normal edit/comment guards and concurrent-revision precondition. Ordinary plan output, including zero rebuilds or removals, cannot certify the forced scope.
3. Obtain explicit consent to replacement and deletion across the entire target presentation with the shown source and command. Consent limited to selected files is insufficient. If the user needs a narrower preservation guarantee, do not force; offer to publish a separate deck with `new` after confirming its destination and name.

## Fetching and checking Google's images

```sh
kumu thumbnails <deck> --out google                  # google/p-01.webp … (800×450)
kumu thumbnails <deck> --pages 3,5 --size large --out google   # 1600×900
kumu lint deck.json --presentation <deck> --copyright "…"     # adds Google-specific checks on the saved deck
kumu compare deck.json --presentation <deck> --copyright "…" --out cmp   # shows the difference from the local rendering side by side
```

- Open the fetched images one page at a time. What to look at is the same checklist as in [visual-review.md](visual-review.md). For pages that look different from the local WebP (an extra line, clipped text), check them side by side with `compare`.
- Always fix the JSON. After a fix, check it with local lint and WebP first, then rebuild with `build`.
- If the JSON is right and Google still differs from the local rendering, that is a kumu problem. Work around it only as far as the user needs, and leave an issue as in [reporting-issues.md](reporting-issues.md).
- `compare` writes `cmp/compare-p-NN.webp`, showing Google, local, and the difference (differing pixels in red) from left to right. Use it to find cases such as text that fit locally but wraps to an extra line in Google.
- The image URLs from `thumbnails` are temporary and open to anyone who has them, so give the user the image files or the deck URL instead.

## When it stops

The messages are what the CLI prints (in Japanese).

| Message | Cause and fix |
|---|---|
| `組み直すと、画面での修正が消え、コメントは付け先を失う: 前に組んだあとに画面で直されている` | Someone edited the deck in Google's editor. See what changed in `google/edited-text`, `google/added-element`, `google/added-page` from `lint deck.json --presentation <deck>`, and copy the edits worth keeping into the JSON. Then follow [Forced rebuilds](#forced-rebuilds) for scope disclosure and consent |
| `… 未解決のコメントが N 件ある` | Read every unresolved thread in full in Google Slides, or fetch the complete threads through the Drive API, then reflect the feedback in the JSON. stderr shows only excerpts from up to five comments. Follow [Forced rebuilds](#forced-rebuilds) for scope disclosure and consent. Leave resolving comments to the user |
| `組んでいる間に共同編集されたため…止める` | Someone edited the deck during the build. Wait a little and start again from `plan` |
| `著作権表示（copyright）を渡してから組む` | Pass `--copyright` or `KUMU_COPYRIGHT` |
| `アイコンがない: <name>` | Find the right name on [Iconify](https://icon-sets.iconify.design/) and fix it |
| `Drive 上の名前は YYYYMMDD_ で始める` | Start the name with a date and `_` |
| HTTP 401, 403 | Credentials expired, or no write access to the folder or deck. Recheck "Authentication", and confirm access with the user |

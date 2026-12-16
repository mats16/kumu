# Writing to Google Slides

After [local review](../SKILL.md), write to Google Slides only when the user asks. `new` creates a deck. `plan` previews changes to an existing deck and `apply` writes them. These commands leave sharing settings alone. Check the pages Google draws.

Checklist before starting (copy it):

```
- [ ] lint reports 0 errors, and every local WebP page has been reviewed
- [ ] Got answers to "Confirm with the user first" below
- [ ] Created the deck with new or updated it with apply
- [ ] Fetched Google's images and looked at every page
```

## Contents

- Confirm with the user first
- Authentication
- Theme
- Create a deck (new)
- Update a deck (plan, apply)
- Forced rebuilds
- Fetching and checking Google's images
- When it stops

## Confirm with the user first

This creates files in Drive and rewrites decks. Ask the following and wait for answers before running anything.

- The Drive folder to put it in (URL or ID)
- The deck name (`YYYYMMDD_name`; it stops if the name does not start with a date)
- The copyright notice (`--copyright`) or the company for a generated notice (`--company`, optional)
- The CSS theme used for local review

When updating an existing deck with `apply`, also confirm which deck will be rewritten: the deck in slides.html's `kumu-google-file-id`, whose `title` and `url` `plan` prints.

Write the byline directly in the cover section of the HTML. Keep the [copyright settings](install.md#user-settings) used for local review when creating or updating the deck. Set `KUMU_COMPANY` or repeat `--company` for a generated notice. The company is not recovered from the existing presentation.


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

## Theme

Use the [CSS theme and master colors](html-slides.md#css-themes) from the reviewed source. Preview theme changes with `plan` before publishing.

## Create a deck (new)

```sh
kumu new <Drive folder> 20261204_データ基盤の見直し slides.html --copyright "…" [--company "…"]
```

- Local images are uploaded through temporary files in Drive, which are deleted when the command finishes.
- If `new` fails, the deck it created is moved to the trash before it stops.
- Make the URL (`https://docs.google.com/presentation/d/<ID>/edit`) from `presentationId` in the output and give it to the user.
- `new` adds `<meta name="kumu-google-file-id" content="ID">` to the HTML head. If writeback fails, keep the created deck and add the ID from the warning manually. A copy retains this destination. Remove the tag before creating an independent presentation.

## Drive metadata

Set `<meta name="description" content="…">` in the HTML head for the Drive description. Omit it to preserve an existing description. Empty content clears it.

On success, kumu writes two Drive `properties` visible to other apps with access to the file. These are `kumu_api_version: "slides/v1"` and `kumu_revision` (the Drive revision ID at build time). The edit check still uses private `appProperties`.

## Update a deck (plan, apply)

```sh
kumu plan slides.html --copyright "…"     # preview changes without writing to Google
kumu apply slides.html --copyright "…"    # update the existing deck from the current source

kumu pages slides.html --brief                         # page numbers
kumu plan slides.html --pages 3 --copyright "…"        # preview the selected pages
kumu apply slides.html --pages 3 --copyright "…"       # apply the same selection
```

- Both commands print the `title` and `url` of the deck identified by `kumu-google-file-id`. Verify the target in `plan` before writing. `apply` recalculates changes from the current source and Google deck. It takes no saved plan and writes without a confirmation prompt. If the destination changes while the command fetches the deck from Google, the command stops before updating it. Verify the ID and run `plan` again.
- `--pages` takes page numbers, the same numbers as `kumu pages`, `lint` and `render`. With `--pages`, the output's `selected` lists each selected page's number, `file` and `title`, as `kumu pages` shows them. Numbers point to a different page once slides.html's pages are reordered, added or removed; after any change to slides.html, run `plan` again before `apply`.

- In the `plan` output, `rebuild` lists pages to rebuild, `kept` is the number of pages left as they are, `remove` the number of pages to delete, and `notes` the pages whose notes change. If `screen` lists reasons (edited on screen, unresolved comments), `apply` will stop (see "When it stops").
- Before an ordinary `apply` without `--force`, run `plan` with the same page arguments and compilation settings. Check both `rebuild` and `remove`; if either exceeds the intended scope, tell the user and resolve it before writing.
- Replacing a page can also rebuild other pages that link to it, including unselected pages and chains of linking pages, because those links need the replacement page's ID. The pages passed with `--pages` are not an exact limit on the pages replaced.
- On a normal `apply`, only pages kept by the plan retain their IDs. Rebuilt pages get replacement IDs and their speaker notes come from the HTML. Changing only `aside data-notes` does not itself rebuild a page.

## Forced rebuilds

Only `apply` accepts `--force`. `plan` previews a normal update. It cannot predict which slides `apply --force` will retain, replace or delete. For consent, treat `apply --force` as an operation on the entire presentation, even with `--pages`.

Before asking for consent:

1. Inspect the complete existing deck and current HTML, including full comment threads. Show the target URL, source deck and proposed command, and an inventory of existing slides by title and position or ID. Explicitly name slides that will be deleted because they have no matching source, including Google-editor additions and pages removed from `slides.html`, even outside the `--pages` selection. Preserve any needed content in the HTML or a separate deck first. If a slide's mapping is uncertain, disclose that it may be deleted; do not promise to retain it.
2. Explain that a full-deck force replaces every slide, and a targeted force can replace or delete slides outside the selection. Replaced slides get new IDs and speaker notes from the HTML; manual edits and comment anchors on replaced or deleted slides are lost. Force bypasses the normal edit/comment guards and concurrent-revision precondition. Ordinary plan output, including zero rebuilds or removals, cannot certify the forced scope.
3. Obtain explicit consent to replacement and deletion across the entire target presentation with the shown source and command. Consent limited to the selected pages is insufficient. If the user needs a narrower preservation guarantee, do not force; offer to create a separate deck with `new` after confirming its destination and name.

## Fetching and checking Google's images

```sh
kumu thumbnails <deck> --out google                  # google/p-01.webp … (800×450)
kumu thumbnails <deck> --pages 3,5 --size large --out google   # 1600×900
kumu lint slides.html --presentation <deck> --copyright "…"     # adds Google-specific checks on the saved deck
kumu compare slides.html --presentation <deck> --copyright "…" --out cmp   # shows the difference from the local rendering side by side
```

- Open the fetched images one page at a time. What to look at is the same checklist as in [visual-review.md](visual-review.md). For pages that look different from the local WebP (an extra line, clipped text), check them side by side with `compare`.
- Always fix the HTML. After a fix, check it with local lint and WebP first, then update the deck with `apply`.
- If the HTML is right and Google still differs from the local rendering, that is a kumu problem. Work around it only as far as the user needs, and leave an issue as in [reporting-issues.md](reporting-issues.md).
- `compare` writes `cmp/compare-p-NN.webp`, showing Google, local, and the difference (differing pixels in red) from left to right. Use it to find cases such as text that fit locally but wraps to an extra line in Google.
- `compare --presentation <deck>` accepts `--size large|medium|small` (default `medium`) and saves Google's images in `<out>/google/<size>`. `compare --google <folder>` reads saved images without calling Google and compares at their width and height; it rejects `--size`. The folder selects the image size, for example `--google cmp/google/large`.
- The image URLs from `thumbnails` are temporary and open to anyone who has them, so give the user the image files or the deck URL instead.

## When it stops

| Symptom | Cause and fix |
|---|---|
| Manual edits detected | Someone edited the deck in Google's editor. See what changed in `google/edited-text`, `google/added-element`, `google/added-page` from `lint slides.html --presentation <deck>`, and copy the edits worth keeping into the HTML. Then follow [Forced rebuilds](#forced-rebuilds) for scope disclosure and consent |
| Unresolved comments | Read every unresolved thread in full in Google Slides, or fetch the complete threads through the Drive API, then reflect the feedback in the HTML. stderr shows only excerpts from up to five comments. Follow [Forced rebuilds](#forced-rebuilds) for scope disclosure and consent. Leave resolving comments to the user |
| Concurrent edit during publication | Someone edited the deck during the update. Wait a little and start again from `plan` |
| Missing copyright notice | Pass `--copyright` or `KUMU_COPYRIGHT` |
| Icon not found | Find the right name on [Iconify](https://icon-sets.iconify.design/) and fix it |
| Invalid Drive file name | Start the name with a date and `_` |
| HTTP 401, 403 | Credentials expired, or no write access to the folder or deck. Recheck "Authentication", and confirm access with the user |

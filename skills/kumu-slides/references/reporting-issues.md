# When kumu itself is wrong

You can see a problem in your own deck, but some problems are in kumu, not in the JSON. Those must be fixed in the library. Work around them in the deck only as far as the user needs now, and leave an issue so the library gets fixed.

## Contents

- Telling a JSON problem from a library problem
- What to do in the deck now
- Making a small reproduction
- Writing and filing the issue

## Telling a JSON problem from a library problem

It is a JSON problem when the CLI or lint names a key, value or page and the fix it suggests works. Fix the JSON.

It is probably a library problem when:

- Google's image and the local WebP differ for the same JSON (`compare` shows an extra line, clipped text, or a shifted shape), and no JSON key explains the difference.
- lint reports something that is not there (a false positive), or misses something the image clearly shows.
- A color, size or position that the docs say is decided automatically comes out wrong (for example, text that is unreadable on its ground).
- The CLI stops with a stack trace or an English runtime error instead of a Japanese message.
- An error message or this skill points at a file, key or command that does not exist, or this skill describes behavior that differs from the CLI.

When unsure, check the key in `kumu schema --brief` and the sample pages in [components.md](components.md) first. If the JSON matches them and the result is still wrong, treat it as a library problem.

## What to do in the deck now

- Do not edit the generated output (SVG, WebP, or the Google deck by hand) to hide it. Regenerating the output or running `kumu apply` would undo it.
- If the user needs the page now, use the smallest JSON workaround (an explicit `color`, a shorter text, a `w`), and add an `authorNotes` line to that page saying what the workaround is for. Add the issue URL to the note once the issue exists, so the workaround can be removed after the fix.
- Tell the user what you found, what you worked around, and that the real fix belongs in kumu.

## Making a small reproduction

1. Make a new, empty folder with a `deck.json` and one page file.
2. Copy only what still shows the problem, and remove the rest. Replace customer names, numbers and wording with neutral text (「見出しの文」「本文」). Use the images in [examples/gallery/assets/](../examples/gallery/assets/) instead of the user's images when the image itself is not the cause.
3. Run the same commands again in that folder and confirm the problem is still there: `lint`, `render` (and `compare` for a Google difference).
4. Record `kumu --version`, how it was installed (uv, pip, npm, Bun, or the standalone binary), the OS, and the theme.

## Writing and filing the issue

Issues go to [mats16/kumu](https://github.com/mats16/kumu/issues). Search first, including closed issues, to avoid a duplicate:

```sh
gh issue list -R mats16/kumu --state all --search "<words from the symptom>"
```

Write the draft in a file (`issue.md`), in this shape:

````markdown
<What is wrong, in one or two sentences>

Reproduction:
```json
{"apiVersion": "slides/v1", "kind": "page", …}
```
Command: `kumu render deck.json --copyright "© Example" --out render`

Expected: <what should happen>
Actual: <what happens; quote the lint diagnostic or error message as printed>

Version: kumu <version> (<install method>, <OS>), theme <name>
````

- Use a short English title that names the symptom (`Body text stays dark on a dark background image`).
- Leave out anything private: customer and company names, the real copyright notice, Drive folder and presentation IDs, deck URLs, and thumbnail URLs (they are open to anyone who has them).
- **The repository is public. Show the draft to the user and file it only after they agree.** Then:

```sh
gh issue create -R mats16/kumu --title "<title>" --body-file issue.md
```

- `gh` cannot attach images. If an image helps (the local WebP, Google's thumbnail, or `compare`'s `compare-p-NN.webp`), tell the user which files to drag into the issue in the browser.
- If `gh` is not available or not signed in, give the user the draft and the reproduction folder, and the link https://github.com/mats16/kumu/issues/new.
- After filing, put the issue URL in the page's `authorNotes` next to the workaround, and give it to the user.

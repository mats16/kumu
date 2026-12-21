# Publish to Google Slides or Docs

[Review the local files](preview.md) first. The commands below create or change real files in Drive. Confirm the destination folder, file name, account and copyright. Replace `FOLDER_ID` with a folder you can write to and use your own copyright notice.

## Authenticate

kumu checks `GOOGLE_OAUTH_ACCESS_TOKEN`, then authorized user credentials at `GOOGLE_APPLICATION_CREDENTIALS`, then gcloud application default credentials. To set up gcloud credentials, run this command and complete browser sign-in.

```sh
gcloud auth application-default login --scopes="https://www.googleapis.com/auth/drive,https://www.googleapis.com/auth/presentations,https://www.googleapis.com/auth/documents,https://www.googleapis.com/auth/cloud-platform"
```

## Create once

Choose the command for your format. Each `new` creates a file, reports its URL and records the Google file ID in the local manifest. Keep that change. Check Drive sharing separately.

```sh
kumu new FOLDER_ID "20261216_Order presentation" deck.json --copyright "© Example"
```

```sh
kumu new FOLDER_ID "20261216_Order checklist" doc.md --copyright "© Example"
```

## Update slides

```sh
kumu plan deck.json --copyright "© Example"
```

Check the URL and changed pages. Replaced pages lose comment anchors. Reconcile any online edits before continuing. Use the same theme, author and composer as in the preview. When ready, update the existing deck and inspect the saved images using its URL in place of `SLIDES_URL`.

```sh
kumu apply deck.json --copyright "© Example"
kumu thumbnails SLIDES_URL --out google-images
```

## Update a document

`apply` can replace the entire body. Copy online changes back to the Markdown first and confirm the destination in `doc.md`. Replace `DOC_URL` with the URL from creation.

```sh
kumu apply doc.md --copyright "© Example"
kumu check DOC_URL doc.md --out google-check
```

Inspect the PDF for page breaks. See [Google Slides](../kumu-slides/references/google-slides.md) and [Docs](../kumu-docs/SKILL.md) for checks and recovery.

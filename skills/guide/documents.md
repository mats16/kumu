# Write a document in Markdown

Save this as `doc.md`. The YAML front matter sets the file name and visible title. Write the body below it.

```md
---
apiVersion: docs/v1
kind: document
name: Orders
title: Orders
---
# Summary

Check each order before shipping.

- Confirm the address
- Check stock
```

```sh
kumu lint doc.md
kumu html doc.md --out doc-web
```

Open `doc-web/index.html`. For page images run `kumu render doc.md --out doc-images`. To add another section, append a heading and paragraphs to `doc.md`.

[Publishing to Google Docs](google.md) replaces the body on updates. Check the final page breaks in the exported PDF. See the [document format](../kumu-docs/references/document.md) for tables, images and page breaks.

The current summary check recognizes Japanese headings such as `要旨`. An English heading such as `Summary` can trigger `structure/no-summary` even when a summary is present. Review the opening paragraph before deciding whether to revise it.

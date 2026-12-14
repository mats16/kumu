# Write a document in Markdown

Save both files in one folder. The manifest lists body files in reading order. The title appears on the document, while `name` identifies the file.

**`doc.json`**

```json
{
  "apiVersion": "docs/v1",
  "kind": "document",
  "name": "Orders",
  "title": "Orders",
  "body": ["body.md"]
}
```

**`body.md`**

```md
# Summary

Check each order before shipping.

- Confirm the address
- Check stock
```

```sh
kumu lint doc.json
kumu html doc.json --out doc-web
```

Open `doc-web/index.html`. For page images run `kumu render doc.json --out doc-images`. To add another section, create `details.md` with a heading and paragraphs, then change `body` to `["body.md", "details.md"]`.

Keep the Markdown files with the manifest. [Publishing to Google Docs](google.md) replaces the body on updates. Check the final page breaks in the exported PDF. See the [document format](../kumu-docs/references/doc-json.md) for tables, images and page breaks.

The current summary check recognizes Japanese headings such as `要旨`. An English heading such as `Summary` can trigger `structure/no-summary` even when a summary is present. Review the opening paragraph before deciding whether to revise it.

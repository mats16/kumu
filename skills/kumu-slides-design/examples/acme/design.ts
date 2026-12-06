// Acme's design: square boxes by default, and two company components (callout, panel).
// Check it with: npx tsc --noEmit && npx kumu lint deck.json --copyright "…" --design ./design.ts
import { defineDesign } from "@mats16/kumu/compile";

export default defineDesign({
  name: "acme",
  // Square boxes contradict the built-in "filled boxes are rounded" rule on purpose, so only that warning is silenced.
  quiet: ["slides-visual-018"],
  elements: {
    // Change a default by filling a key the page did not write. A value written on the page still wins.
    box: { expand: (e) => ({ shape: "rectangle", ...e }) },
    tag: { expand: (e) => ({ shape: "rectangle", ...e }) },
    card: { expand: (e) => ({ shape: "rectangle", ...e }) },
    text: { expand: (e) => (e.fill && !e.shape ? { ...e, shape: "rectangle" } : e) },

    // A new component. tone is a key this design adds, so expand uses it up and returns only built-in keys.
    // id, x, y, w and h move to the returned text by themselves, and the text then gets this design's text default.
    callout: {
      schema: { required: { text: "md" }, optional: { tone: ["info", "warn"] } },
      expand: ({ tone, ...e }) => ({ ...e, type: "text", fill: tone === "warn" ? "ACCENT_SOFT" : "PANEL" }),
    },

    // A container. The page's own items are kept as written (and are rewritten by this design too).
    panel: {
      schema: { required: { title: "s", items: "kids" } },
      expand: (e) => ({ type: "stack", items: [{ type: "text", text: e.title, fontSize: 14, bold: true }, ...e.items] }),
    },
  },
});

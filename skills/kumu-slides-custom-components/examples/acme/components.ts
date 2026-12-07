// Acme's custom components: square boxes by default, and two company components (callout, panel).
// Check it with: npx tsc --noEmit && npx kumu lint deck.json --copyright "…" --components ./components.ts
import { defineComponents, type BuiltinElementJson } from "@mats16/kumu/compile";

export default defineComponents({
  name: "acme",
  // Square boxes contradict the built-in "filled boxes are rounded" rule on purpose, so only that warning is silenced.
  quiet: ["slides-visual-018"],
  components: {
    // Change a default by filling a key the page did not write. A value written on the page still wins.
    box: { expand: (e) => ({ shape: "rectangle", ...e }) },
    tag: { expand: (e) => ({ shape: "rectangle", ...e }) },
    card: { expand: (e) => ({ shape: "rectangle", ...e }) },
    text: { expand: (e) => (e.backgroundColor && !e.shape ? { ...e, shape: "rectangle" } : e) },

    // A new component. tone is a key these custom components add, so expand uses it up and returns only built-in keys.
    // id, x, y, w and h move to the returned text by themselves, and the text then gets the text default of these custom components.
    callout: {
      schema: { required: { text: "markup" }, optional: { tone: ["info", "warn"] } },
      expand: ({ tone, ...e }) => ({ ...e, type: "text", backgroundColor: tone === "warn" ? "ACCENT_SOFT" : "PANEL" }),
    },

    // A container. The page's own items are kept as written (and are rewritten by these custom components too).
    // satisfies BuiltinElementJson makes tsc stop a misspelled built-in key in the parts written here.
    panel: {
      schema: { required: { title: "string", items: "elements" } },
      expand: (e) => ({ type: "stack", items: [{ type: "text", text: e.title, fontSize: 14, bold: true } satisfies BuiltinElementJson, ...e.items] }),
    },
  },
});

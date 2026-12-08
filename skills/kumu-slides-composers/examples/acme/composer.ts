import { defineComposer, type BuiltinElementJson } from "@mats16/kumu/compile";

export default defineComposer({
  name: "acme",
  extends: "sharp",
  components: {
    card: { expand: (e) => ({ fontSize: 16, ...e }) },

    callout: {
      schema: { required: { text: "markup" }, optional: { tone: ["info", "warn"] } },
      expand: ({ tone, ...e }) => ({ ...e, type: "text", backgroundColor: tone === "warn" ? "ACCENT_SOFT" : "PANEL" }),
    },

    panel: {
      schema: { required: { title: "string", items: "elements" } },
      expand: (e) => ({ type: "stack", items: [{ type: "text", text: e.title, fontSize: 14, bold: true } satisfies BuiltinElementJson, ...e.items] }),
    },
  },
  page: {
    expand: (p, ctx) => {
      if (ctx.pageType !== "page") return p;
      const kicker = typeof p.kicker === "string" ? { text: p.kicker } : p.kicker;
      return { ...p, kicker: { text: ctx.chapter?.title ?? "概要", ...kicker } };
    },
  },
});

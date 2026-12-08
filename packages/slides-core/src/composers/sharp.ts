// 組み込みの composer「sharp」: 箱を四角にし、本文のキッカーを左上の角タブに、札を右上角に置く。
// 公開型と defineComposer に渡す形だけで書く（利用者が自分の composer を書くときの見本にもなる）。
import type { Composer, ElementJson, PageChrome } from "../composer.ts";

const rect = (e: ElementJson): ElementJson => (e.shape ? e : { ...e, shape: "rectangle" });
const rectIfFilled = (e: ElementJson): ElementJson => (e.backgroundColor && !e.shape ? { ...e, shape: "rectangle" } : e);

export const sharp: Composer = {
  name: "sharp",
  quiet: ["slides-visual-018"],
  components: {
    card: { expand: rect },
    tag: { expand: rect },
    stat: { expand: rect },
    code: { expand: rect },
    gantt: { expand: rect },
    box: { expand: rectIfFilled },
    text: { expand: rectIfFilled },
    flow: {
      expand: (e) => {
        if (!Array.isArray(e.nodes)) return e;
        let changed = false;
        const nodes = e.nodes.map((n: unknown) => {
          if (n && typeof n === "object" && !Array.isArray(n) && !(n as Record<string, unknown>).shape) {
            changed = true;
            return { shape: "rectangle", ...n };
          }
          return n;
        });
        return changed ? { ...e, nodes } : e;
      },
    },
  },
  page: {
    expand: (p, ctx) => {
      const next: PageChrome = { ...p };
      if (ctx.pageType === "page") {
        const chapterNum = ctx.chapter?.num.trim() ? ctx.chapter.num : "00";
        if (next.kicker === undefined) {
          next.kicker = { placement: "corner", num: chapterNum };
        } else {
          const k = typeof next.kicker === "string" ? (next.kicker.trim() ? { text: next.kicker } : {}) : { ...next.kicker };
          const placement = k.placement ?? "corner";
          next.kicker = {
            ...k,
            placement,
            ...(placement === "corner" && k.num === undefined ? { num: chapterNum } : {}),
          };
        }
        if (next.takeaway !== undefined) {
          const t = typeof next.takeaway === "string" ? { text: next.takeaway } : { ...next.takeaway };
          next.takeaway = t.shape ? t : { shape: "rectangle", ...t };
        }
      }
      if (Array.isArray(next.badges) && next.badges.length > 0 && next.badgePlacement === undefined) {
        next.badgePlacement = "corner";
      }
      return next;
    },
  },
};

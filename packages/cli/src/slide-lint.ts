import { assertPageRange } from "@kumu/slides-google/presentation/page-selection";
import { fontsCacheDir } from "@kumu/core/home";
import { KumuError } from "@kumu/core/errors";
import { isHtml, htmlManifest, loadDeckWithFonts } from "@kumu/slides-google/prepare-deck";
import { readJson } from "@kumu/core/fs";
import { nodeFs } from "@kumu/core/fs-node";
import { GoogleClient, SLIDES } from "@kumu/google";
import { fileId } from "@kumu/core/remote";
import { lintDeck } from "@kumu/slides-google/lint-deck";
import { lintLedgerFile, type Diagnostic, type SuppressedDiagnostic } from "@kumu/slides-google/lint";
import { isRefsFile } from "@kumu/core/references";
import { isBlank, themeFrom, themePages } from "@kumu/slides-core/theme";
import { one } from "./args.ts";
import { today, out } from "./runtime.ts";
import { need } from "./commands.ts";
import { pages, slideLoadOptions, targetThemeOptions, type SlideArgs } from "./slide-options.ts";
import { readLedger } from "./references.ts";

/** lint --brief の 1 件 1 行。ページの順、同じページは error を先に。where のない指摘は - にして列をそろえる。抑制した指摘も理由つきで末尾に出す */
export function lintLines(ds: Diagnostic[], suppressed: SuppressedDiagnostic[] = [], whole = "deck"): string {
  const format = (rows: string[][]) => {
    const w = [0, 1, 2, 3].map((c) => Math.max(...rows.map((r) => r[c]!.length)));
    return rows.map((r) => r.map((x, c) => (c < 4 ? x.padEnd(w[c]!) : x)).join("  ")).join("\n");
  };
  const body = ds.length
    ? format([...ds].sort((x, y) => x.page - y.page || +(x.severity !== "error") - +(y.severity !== "error"))
        .map((d) => [d.page ? `p${d.page}` : whole, d.severity, d.rule, d.where ?? "-", d.message.replace(/\r?\n/g, "\\n")]))
    : "No findings";
  if (!suppressed.length) return body;
  const sup = format([...suppressed].sort((x, y) => x.page - y.page)
    .map((d) => [d.page ? `p${d.page}` : "deck", "suppressed", d.rule, d.where ?? "-", `Reason: ${d.reason.replace(/\r?\n/g, "\\n")} (${d.message.replace(/\r?\n/g, "\\n")})`]));
  return `${body}\n\n-- Suppressed: ${suppressed.length} --\n${sup}`;
}

export async function lintSlides(a: SlideArgs, client: GoogleClient): Promise<void> {
  need(a, 2);
  const input = isHtml(a.pos[1]) ? undefined : readJson(a.pos[1]!, nodeFs());
  if (isRefsFile(input)) {
    const deckOnly = ["--presentation", "--pages", "--external", "--no-suppress"].filter((k) => a.flags.has(k) || a.bools.has(k));
    if (deckOnly.length) throw new KumuError(`Deck-only lint options: ${deckOnly.join(", ")}. Remove them for a ledger or pass deck.json to check pages too.`);
    const ds = lintLedgerFile(readLedger(a.pos[1]!).scope, a.pos[1]!, today());
    out(a.bools.has("--brief") ? lintLines(ds, [], "ledger") : { file: a.pos[1], diagnostics: ds, suppressed: [] });
    if (ds.some((d) => d.severity === "error")) process.exitCode = 1;
    return;
  }
  const pid = one(a, "--presentation");
  const google = pid ? await client.request("GET", `${SLIDES}/${fileId(pid)}`) : undefined;
  const html = isHtml(a.pos[1]) || htmlManifest(input);
  const target = google && !html ? await targetThemeOptions(a, google, a.pos[1]!) : undefined;
  const opts = target?.options ?? slideLoadOptions(a);
  // Blank が壊れたデッキも点検できるよう、読み取り用の要求には仮のレイアウトを使う。
  if (target && opts.themeFromDeck && !opts.themeFromDeck.layouts?.some(isBlank))
    opts.themeFromDeck = { masters: opts.themeFromDeck.masters, layouts: themePages(target.resolved.name, target.resolved.table).layouts };
  const { loaded: l, metrics } = await loadDeckWithFonts(a.pos[1]!, { ...opts, logWarnings: false }, fontsCacheDir());
  const { diagnostics: ds, suppressed: sp } = await lintDeck(l, {
    copyright: l.deck.copyright, metrics, today: today(), external: a.bools.has("--external"),
    noSuppress: a.bools.has("--no-suppress"), google, targetTheme: google && html ? [l.theme, themeFrom(l.pages)] : target?.localTheme ?? undefined,
  });
  const sel = pages(a), n = google?.slides?.length ?? l.deck.slides.length;
  assertPageRange(sel, n);
  // デッキ全体を見る規則（見出しの数・表紙・扉・章）のため、点検は全ページで行い、出すものだけを絞る
  const shown = sel ? ds.filter((d) => d.page === 0 || sel.includes(d.page)) : ds;
  const shownSuppressed = sel ? sp.filter((d) => d.page === 0 || sel.includes(d.page)) : sp;
  if (a.bools.has("--brief")) out(lintLines(shown, shownSuppressed));
  else out({ file: a.pos[1], slides: sel ? n : l.deck.slides.length, ...(sel ? { pages: sel } : {}), diagnostics: shown, suppressed: shownSuppressed });
  // 黙って 0 で終わると、デッキ全体が直ったと読み違えるため
  const hidden = ds.filter((d) => d.severity === "error" && !shown.includes(d));
  if (hidden.length) console.error(`${hidden.length} error${hidden.length === 1 ? "" : "s"} on other pages (${[...new Set(hidden.map((d) => `p${d.page}`))].join(", ")}). Omit --pages to see them.`);
  if (shown.some((d) => d.severity === "error")) process.exitCode = 1;
  return;
}

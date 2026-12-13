import { useEffect, useRef, useState } from "preact/hooks";
import { tr } from "@kumu/ui";
import { pageFromHash } from "@kumu/viewer/page-links";
import { targetName, type Target } from "./hit.ts";
import { loadWebFonts } from "@kumu/render/webfonts";
import type { Annotations } from "../../../live-feedback.ts";
import type { CompareItem } from "../../../variants/evaluate.ts";
import type { SlidesState } from "../../server/slides.ts";
import { call, useApi } from "../api.ts";

const EMPTY: SlidesState = { selection: null, proposal: null, building: false, buildError: "", undo: null, feedback: [] };

/** 案の書体も、ページと同じく Google Fonts から読む（案で初めて使う書体・字もそろえてから見せる） */
async function loadVariantFonts(svgs: string[]): Promise<void> {
  const need = new Map<string, Set<string>>();
  for (const svg of svgs) {
    for (const span of Array.from(new DOMParser().parseFromString(svg, "image/svg+xml").querySelectorAll("tspan[font-family]"))) {
      const key = `${span.getAttribute("font-family")!.replace(/^["']|["']$/g, "")}:${span.getAttribute("font-weight") ?? "400"}`;
      const chars = need.get(key) ?? new Set<string>();
      for (const c of span.textContent ?? "") chars.add(c);
      need.set(key, chars);
    }
  }
  await loadWebFonts(need).catch(() => {}); // 取れない書体はブラウザーの代わりの書体で描く
}

// 自動案だけを ID で訳す。Agent が付けた名前や説明は同じ ID でも原文を使う。
const variantText: Readonly<Record<string, [string, string]>> = {
  original: ["Original", "Current source JSON"],
  panel: ["Light background", "Group the content on a light PANEL background."],
  "accent-bar": ["Left accent bar", "Add an ACCENT bar to the left edge of each rectangular card."],
  inverse: ["Dark background", "Use an INVERSE fill to emphasize the content."],
  align: ["Change alignment", "Switch between left and center alignment."],
  borders: ["Change borders", "Switch between grid lines and horizontal rules."],
  zebra: ["Alternate row colors", "Toggle alternating row backgrounds."],
  "mark-shape": ["Change number markers", "Switch between circles and rounded rectangles."],
  gap: ["Change spacing", "Increase or reduce spacing between items."],
  "ratio-2-1": ["Wider left column (2:1)", "Give the left column twice the width of the right."],
  "ratio-1-2": ["Wider right column (1:2)", "Give the right column twice the width of the left."],
  columns: ["Change columns", "Rearrange the same items in a different number of columns."],
  orientation: ["Change orientation", "Switch between horizontal and vertical bars."],
  ticks: ["Toggle tick marks", "Show or hide axis ticks alongside the bar values."],
  border: ["Toggle image border", "Show or hide a light border around the image."],
};

export type Toast = { message: string; error?: boolean; undo?: string };

/** 比較案は複数タブで共有する。選択の要求順と作成中の案、書きかけの指示はタブごとに管理する。 */
export function useVariants(live: SlidesState | null, page: number, {
  go, onPick, onProposal, setToast,
}: { go(i: number): void; onPick(): void; onProposal(): void; setToast(t: Toast): void }) {
  const state = live ?? EMPTY;
  const { slidesApi: api } = useApi();
  const [active, setActive] = useState(0);
  const [readyId, setReadyId] = useState<string>();
  const [draft, setDraft] = useState("");
  const [picked, setPicked] = useState<(Target & { page: number }) | null>(null);
  const [details, setDetails] = useState(false);
  const [annotating, setAnnotating] = useState<{ proposalId: string; item: CompareItem } | null>(null);
  const [sending, setSending] = useState(false);
  const selectionRequest = useRef(0);
  const selectionUpdates = useRef(Promise.resolve());
  useEffect(() => () => { selectionRequest.current++; }, []);

  const proposal = state.proposal, selection = state.selection;
  const firstState = useRef(true);
  const here = <T extends { page: number }>(t: T | null | undefined): T | null => (t?.page === page + 1 ? t : null);
  // 新しい案が届いたら、その案の書体をそろえてから見せる。Agent の提案は案 1 から、組み込みの変換は元の状態から見せる
  useEffect(() => {
    if (!live) return;
    // 初回の状態に残っている比較案は、検索などで指定されたページを上書きしない。
    const keepPage = firstState.current && pageFromHash() !== undefined;
    firstState.current = false;
    if (!proposal) return;
    if (proposal.byAgent) onProposal();
    setActive(proposal.byAgent ? Math.min(1, proposal.variants.length) : 0);
    setDraft("");
    if (!keepPage && proposal.page !== page + 1) go(proposal.page - 1);
    let on = true;
    void loadVariantFonts([proposal.original, ...proposal.variants].map((v) => v.svg)).then(() => { if (on) setReadyId(proposal.id); });
    return () => { on = false; };
  }, [live !== null, proposal?.id]);
  useEffect(() => { if (!selection) setDraft(""); }, [selection]);

  const shownProposal = here(proposal);
  const items: CompareItem[] = shownProposal && readyId === shownProposal.id ? [shownProposal.original, ...shownProposal.variants] : [];
  if (document.documentElement.lang === "en" && shownProposal) {
    for (const [i, it] of items.entries()) {
      const text = variantText[it.id];
      if (text && (!shownProposal.byAgent || i === 0)) items[i] = { ...it, label: text[0], description: text[1] };
    }
  }
  const item = items[active];
  const loading = !!(here(picked) || (here(selection) && state.building) || (shownProposal && readyId !== shownProposal.id));

  const fail = (e: unknown) => setToast({ message: (e as Error).message, error: true });
  // 本文の到着順も応答順も保証されないので、選択・案の作成・解除を操作した順に送る
  function updateSelection<T>(update: () => Promise<T>): Promise<T> {
    const result = selectionUpdates.current.then(update);
    selectionUpdates.current = result.then(() => {}, () => {});
    return result;
  }
  async function openTarget(t: Target, pageNo: number): Promise<void> {
    const request = ++selectionRequest.current;
    onPick();
    setPicked({ ...t, page: pageNo });
    try {
      await updateSelection(async () => {
        if (request !== selectionRequest.current) return;
        const { selection: s } = await call(api.selection.$put({ json: { file: t.file, pointer: t.pointer, page: pageNo } }));
        if (request !== selectionRequest.current) return;
        if (s.editable) await call(api.proposals.$post({ json: { file: s.file, pointer: s.pointer, page: s.page } }));
      });
    } catch (e) { if (request === selectionRequest.current) fail(e); }
    finally { if (request === selectionRequest.current) setPicked(null); }
  }
  function closeSelection(): void {
    selectionRequest.current++;
    setPicked(null);
    void updateSelection(() => call(api.selection.$delete())).catch(fail);
  }
  async function adopt(it: CompareItem): Promise<void> {
    const p = shownProposal;
    if (!p) return;
    try {
      const r = await call(api.apply.$post({ json: { file: p.file, pointer: p.pointer, value: it.value, baseHash: p.baseHash, proposalId: p.id, variantId: it.id } }));
      setToast({ message: tr(`Applied ${it.label}`, `反映しました (${it.label})`), undo: r.undoId });
    } catch (e) { fail(e); }
  }
  async function undo(id?: string): Promise<void> {
    try { await call(api.undo.$post({ json: id ? { undoId: id } : {} })); setToast({ message: tr("Undid the last change", "直前の変更を元に戻しました") }); }
    catch (e) { fail(e); }
  }
  async function sendFeedback(proposalId: string, it: CompareItem, marks: Annotations, prompt: string): Promise<void> {
    await call(api.feedback.$post({ json: { proposalId, variantId: it.id, prompt, ...marks } }));
  }
  async function sendText(): Promise<void> {
    if (!item || !shownProposal || sending) return;
    const prompt = draft;
    setSending(true);
    try { await sendFeedback(shownProposal.id, item, { comments: [], strokes: [] }, prompt); setDraft((d) => (d === prompt ? "" : d)); }
    catch (e) { fail(e); }
    finally { setSending(false); }
  }
  function select(i: number): void { if (i >= 0 && i < items.length) setActive(i); }

  const lastSent = state.feedback.at(-1);
  // 押した直後は、サーバーの選択が届く前から押した要素を見せる
  const pending = here(picked), chosen = pending ? null : here(selection);
  const target = pending ?? shownProposal ?? chosen;
  const name = pending ? targetName(pending) : shownProposal?.target ?? chosen?.target ?? "";
  return {
    selection: { target, name, chosen, openTarget, closeSelection },
    comparison: { loading, shownProposal, items, active, item, select, adopt, buildError: state.buildError, details, setDetails },
    feedback: { annotating, setAnnotating, sendFeedback, draft, setDraft, sending, sendText, status: lastSent?.status },
    undo, undoId: state.undo?.id, setToast,
  };
}

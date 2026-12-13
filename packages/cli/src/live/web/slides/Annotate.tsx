// 比較中の案を固定し、ページの座標のコメント（クリック）と線（ドラッグ）をまとめて Agent に送る。
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, PenLayer, SvgView, tr } from "@kumu/ui";
import type { Annotations, Point } from "../../../live-feedback.ts";
import type { CompareItem } from "../../../variants/evaluate.ts";

export function Annotate({ item, prompt, send, close }: { item: CompareItem; prompt: string; send: (marks: Annotations, prompt: string) => Promise<void>; close: () => void }) {
  const [comments, setComments] = useState<(Point & { text: string })[]>([]);
  const [strokes, setStrokes] = useState<Point[][]>([]);
  const [note, setNote] = useState(prompt);
  const [status, setStatus] = useState("");
  const [sending, setSending] = useState(false);
  const frame = useRef<HTMLDivElement>(null), side = useRef<HTMLDivElement>(null), cancel = useRef<HTMLButtonElement>(null);
  const gesture = useRef<{ id: number; x: number; y: number; points: Point[]; drawing: boolean; index: number } | null>(null);
  const size = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(item.svg), w = Number(size?.[1] ?? 960), h = Number(size?.[2] ?? 540);
  useEffect(() => cancel.current?.focus(), []);
  const focusComment = (i: number) => requestAnimationFrame(() => side.current?.querySelectorAll<HTMLTextAreaElement>(".live-comment textarea")[i]?.focus());

  const point = (e: PointerEvent): Point => {
    const r = frame.current!.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) };
  };
  const down = (e: PointerEvent) => {
    if (e.button !== 0 || gesture.current || sending) return;
    e.preventDefault();
    frame.current!.setPointerCapture(e.pointerId);
    gesture.current = { id: e.pointerId, x: e.clientX, y: e.clientY, points: [point(e)], drawing: false, index: -1 };
  };
  const move = (e: PointerEvent) => {
    const g = gesture.current;
    if (!g || e.pointerId !== g.id) return;
    if (!g.drawing && Math.hypot(e.clientX - g.x, e.clientY - g.y) > 4) {
      if (strokes.length >= 100) { setStatus(tr("You can draw up to 100 strokes.", "手書きは 100 本までです")); return; }
      g.drawing = true;
      g.index = strokes.length;
    }
    if (g.drawing && g.points.length < 2000) {
      const points = g.points = [...g.points, point(e)], index = g.index;
      setStrokes((s) => { const next = s.slice(); next[index] = points; return next; });
    }
  };
  const up = (e: PointerEvent) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    gesture.current = null;
    if (g.drawing || comments.length >= 50) return;
    setComments((c) => [...c, { ...point(e), text: "" }]);
    focusComment(comments.length);
  };
  const submit = () => {
    const blank = comments.findIndex((c) => !c.text.trim());
    if (blank >= 0) { setStatus(tr(`Fill in or delete comment ${blank + 1}.`, `コメント ${blank + 1} に指示を入力するか、削除してください`)); focusComment(blank); return; }
    setSending(true);
    setStatus(tr("Sending…", "送信中…"));
    send({ comments, strokes }, note).then(close, (e) => { setStatus((e as Error).message); setSending(false); });
  };

  return (
    <div class="live-annotate" role="dialog" aria-label={tr("Add comments and drawings", "コメント・手書きで指示")} aria-modal="true">
      <div class="live-bar">
        <span class="live-brand">KUMU / ANNOTATE</span>
        <strong class="live-grow">{item.label}</strong>
        <button ref={cancel} type="button" class="kumu-btn" onClick={close}>{tr("Back to comparison (Esc)", "比較に戻る (Esc)")}</button>
      </div>
      <div class="live-annotate-body">
        <div ref={frame} class="live-annotate-frame" data-live-annotation="" style={{ aspectRatio: `${w} / ${h}` }}
          onPointerDown={down} onPointerMove={move} onPointerUp={up}
          onPointerCancel={() => { const g = gesture.current; if (g?.drawing) setStrokes((s) => s.filter((_, i) => i !== g.index)); gesture.current = null; }}
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}>
          <SvgView svg={item.svg} />
          <PenLayer class="live-annotate-ink" width={w} height={h} strokes={strokes.map((points) => ({ points }))}>
            {comments.map((p, i) => <g key={i}><circle cx={p.x * w} cy={p.y * h} r="10" /><text x={p.x * w} y={p.y * h + 4}>{i + 1}</text></g>)}
          </PenLayer>
        </div>
        <div ref={side} class="live-annotate-side">
          <strong>{tr("Comments", "コメント")}</strong>
          {!comments.length && <div class="live-hint">{tr("Click to add a comment. Drag to draw a line.", "伝えたい場所をクリックして、コメントを追加。ドラッグすると線を描けます。")}</div>}
          {comments.map((c, i) => (
            <div key={i} class="live-comment">
              <span class="live-pin">{i + 1}</span>
              <textarea placeholder={tr(`${i + 1}: What should change here?`, `${i + 1}: この場所への指示`)} aria-label={tr(`Comment ${i + 1}`, `コメント ${i + 1}`)} maxLength={4000} value={c.text}
                onInput={(e) => { const text = e.currentTarget.value; setComments((all) => all.map((x, j) => (j === i ? { ...x, text } : x))); }} />
              <button type="button" class="kumu-icon-btn" aria-label={tr(`Delete comment ${i + 1}`, `コメント ${i + 1} を削除`)} onClick={() => setComments((all) => all.filter((_, j) => j !== i))}>×</button>
            </div>
          ))}
        </div>
      </div>
      <div class="live-bar">
        <Button onClick={() => setStrokes((s) => s.slice(0, -1))}>{tr("Undo last stroke", "最後の線を消す")}</Button>
        <textarea class="live-annotate-note" placeholder={tr("General instructions (optional)", "全体への指示（任意）")} aria-label={tr("General instructions", "全体への指示")} maxLength={8000} value={note} onInput={(e) => setNote(e.currentTarget.value)} />
        <Button primary disabled={sending} onClick={submit}>{tr("Send to agent", "Agent に送信")}</Button>
        <span class="kumu-feedback" role="status">{status}</span>
      </div>
    </div>
  );
}

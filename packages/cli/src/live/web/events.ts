// SSE は session の後にその形式の state を送る。接続をやり直すと両方の最新値が届く。
import { useEffect, useState } from "preact/hooks";
import type { CanvasState } from "../server/canvas.ts";
import type { Session } from "../server/preview.ts";
import type { SlidesState } from "../server/slides.ts";

type LiveSession = Session & (
  | { kind: "slides"; state: SlidesState | null }
  | { kind: "canvas"; state: CanvasState | null }
  | { kind: "docs"; state: null }
);

// 同一ポートの接続枠を非表示のタブが占有しない。復帰時は最新の状態を受け取る。
export function visibleEvents(path: string, subscribe: (events: EventSource) => void) {
  let events: EventSource | undefined;
  const update = () => {
    if (document.hidden) {
      events?.close();
      events = undefined;
    } else if (!events) {
      events = new EventSource(path);
      subscribe(events);
    }
  };
  document.addEventListener("visibilitychange", update);
  update();
  return () => {
    document.removeEventListener("visibilitychange", update);
    events?.close();
  };
}

export function useLive(): LiveSession | null {
  const [view, setView] = useState<LiveSession | null>(null);
  useEffect(() => visibleEvents(`/api${location.pathname}/events`, es => {
    es.addEventListener("session", (e) => {
      const session: Session = JSON.parse(e.data);
      setView((old) => {
        if (session.kind === "slides") return { ...session, state: old?.kind === session.kind && old.previewId === session.previewId ? old.state : null };
        if (session.kind === "canvas") return { ...session, state: old?.kind === session.kind && old.previewId === session.previewId ? old.state : null };
        return { ...session, state: null };
      });
    });
    es.addEventListener("state", (e) => {
      const state = JSON.parse(e.data);
      setView((old) => old && old.kind !== "docs" ? { ...old, state } : old);
    });
  }), []);
  return view;
}

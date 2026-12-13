// SSE の session と state を、届いた値で丸ごと置き換える。つなぎ直しは EventSource に任せる（そのときに今の値がまた届く）。
import { useEffect, useState } from "preact/hooks";
import type { Session } from "../server/preview.ts";

export function useLive<S>(): { session: Session | null; state: S | null } {
  const [view, setView] = useState<{ session: Session | null; state: S | null }>({ session: null, state: null });
  useEffect(() => {
    const es = new EventSource(`/api${location.pathname}/events`);
    es.addEventListener("session", (e) => {
      const session: Session = JSON.parse((e as MessageEvent<string>).data);
      setView((old) => ({ session, state: old.session?.previewId === session.previewId ? old.state : null }));
    });
    es.addEventListener("state", (e) => setView((old) => ({ ...old, state: JSON.parse((e as MessageEvent<string>).data) })));
    return () => es.close();
  }, []);
  return view;
}

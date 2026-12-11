// SSE の session と state を、届いた値で丸ごと置き換える。つなぎ直しは EventSource に任せる（そのときに今の値がまた届く）。
import { useEffect, useState } from "preact/hooks";
import type { Session } from "../server/preview.ts";

export function useLive<S>(): { session: Session | null; state: S | null } {
  const [session, setSession] = useState<Session | null>(null);
  const [state, setState] = useState<S | null>(null);
  useEffect(() => {
    const es = new EventSource("/api/events");
    es.addEventListener("session", (e) => setSession(JSON.parse((e as MessageEvent<string>).data)));
    es.addEventListener("state", (e) => setState(JSON.parse((e as MessageEvent<string>).data)));
    return () => es.close();
  }, []);
  return { session, state };
}

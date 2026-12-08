// Google の代わり（GoogleClient の fetch を差し替える）。
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GoogleClient } from "@kumu/google";
import { MERMAID_SCALE } from "@kumu/docs-core/doc";
import { MERMAID_DIR } from "../src/mermaid.ts";

export type Call = { method: string; url: string; body: any };

/** batchUpdate を順に貯め、読み取りには決まった形を返す。images は carry が載せる画像の数。get で読み取りを足す。 */
export function fakeApi(o: { images?: number; get?: (url: string) => unknown; before?: (call: Call) => unknown } = {}) {
  const st = { batches: [] as any[][], calls: [] as Call[], table: null as [number, number, number] | null, revision: 1 };
  const json = (x: unknown) => new Response(JSON.stringify(x), { status: 200 });
  const client = new GoogleClient({
    token: "t",
    err: () => {},
    fetch: async (url, init) => {
      const method = init.method ?? "GET";
      const raw = typeof init.body === "string" ? init.body : null;
      const body = raw && raw.startsWith("{") ? JSON.parse(raw) : null;
      st.calls.push({ method, url, body });
      const override = o.before?.({ method, url, body });
      if (override !== undefined) return override instanceof Response ? override : json(override);
      if (url.endsWith(":batchUpdate") && url.includes("/documents/")) {
        if (body.writeControl?.requiredRevisionId !== String(st.revision)) return new Response("リビジョンが違う", { status: 400 });
        st.revision++;
        const reqs = body.requests;
        st.batches.push(reqs);
        for (const r of reqs) {
          if (!r.insertTable) continue;
          const at = r.insertTable.location.index;
          const cap = reqs.find((x: any) => x.insertText?.location.index === at)?.insertText.text ?? "";
          st.table = [at + 1 + cap.length, r.insertTable.rows, r.insertTable.columns];
        }
        return json({ ...(reqs[0]?.createFooter ? { replies: [{ createFooter: { footerId: "f1" } }] } : {}), writeControl: { requiredRevisionId: String(st.revision) } });
      }
      const extra = o.get?.(url);
      if (extra !== undefined) return json(extra);
      if (url.includes("/upload/")) return json({ id: "carrier" });
      if (url.includes("slides(pageElements(image(contentUrl)))")) return json({ slides: Array.from({ length: o.images ?? 0 }, (_, i) => ({ pageElements: [{ image: { contentUrl: `https://carry/${i}` } }] })) });
      if (method === "PATCH" || method === "DELETE") return json({});
      if (url.includes("body(content(endIndex))")) return json({ body: { content: [{ endIndex: 1 }, { endIndex: 10 }] } });
      if (url.includes("tableCells")) {
        const [s, nr, nc] = st.table!;
        const rows = Array.from({ length: nr }, (_, r) => ({ tableCells: Array.from({ length: nc }, (_, c) => ({ content: [{ startIndex: s + 3 + r * (2 * nc + 1) + 2 * c }] })) }));
        return json({ body: { content: [{ startIndex: 0 }, { startIndex: s, table: { tableRows: rows } }] } });
      }
      if (url.includes("body(content(startIndex))")) {
        const [s, nr, nc] = st.table!;
        return json({ body: { content: [{ startIndex: s + 3 + nr * (2 * nc + 1) }] } });
      }
      if (url.includes("defaultFooterId")) return json({});
      if (url.endsWith("?fields=body,revisionId")) return json({ body: { content: [] }, revisionId: String(st.revision) });
      if (url.endsWith("?fields=body")) return json({ body: { content: [] } });
      throw new Error(`知らない呼び出し: ${method} ${url}`);
    },
  });
  return Object.assign(st, { client });
}

export const MM_PX = Math.round((80 / 25.4) * 96 * MERMAID_SCALE); // 仮の mermaid の図の幅（画素）。80 mm

/** 描かずに、幅 px の仮の PNG を base の mermaid/ に置く。 */
export const fakeMermaid = (base: string, px = MM_PX) => (code: string): string => {
  const p = join(MERMAID_DIR, createHash("sha1").update(code, "utf8").digest("hex").slice(0, 12) + ".png");
  mkdirSync(join(base, MERMAID_DIR), { recursive: true });
  const b = Buffer.alloc(24);
  Buffer.from("\x89PNG\r\n\x1a\n", "latin1").copy(b);
  b.writeUInt32BE(px, 16);
  b.writeUInt32BE(100, 20);
  writeFileSync(join(base, p), b);
  return p;
};

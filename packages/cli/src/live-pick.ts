// kumu live をファイルなしで呼んだとき、今のフォルダの kumu の JSON から開くものをブラウザーで選ばせる。
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { KumuError } from "@kumu/core/errors";
import { openInOs } from "./serve.ts";
import { checkLocalGuard, liveErrorStatus } from "./live.ts";

export type LiveCandidate = { file: string; kind: "slides" | "canvas" | "docs"; title: string; detail: string; disabledReason?: string };

export function canOpenLive(candidate: LiveCandidate): boolean {
  return candidate.kind !== "docs" && !candidate.disabledReason;
}

/** dir の slides/v1 の deck・canvas/v1・docs/v1 を名前順に返す。docs は一覧に見せるだけで、live では開けない。 */
export function liveInputs(dir: string): LiveCandidate[] {
  const found = readdirSync(dir).filter((f) => f.endsWith(".json")).sort().flatMap((file): LiveCandidate[] => {
    let j: Record<string, unknown>;
    try { j = JSON.parse(readFileSync(join(dir, file), "utf8")); } catch { return []; }
    if (!j || typeof j !== "object") return [];
    const text = (v: unknown) => (typeof v === "string" ? v : ""), count = (v: unknown) => (Array.isArray(v) ? v.length : 0);
    if (j.apiVersion === "slides/v1" && j.kind === "deck") return [{ file, kind: "slides", title: text(j.name), detail: `${count(j.pages)} ページ` }];
    if (j.apiVersion === "canvas/v1") return [{ file, kind: "canvas", title: text(j.name), detail: `${count(j.nodes)} ノード` }];
    if (j.apiVersion === "docs/v1") return [{ file, kind: "docs", title: text(j.title) || text(j.name), detail: text(j.subtitle) }];
    return [];
  });
  if (!found.some((c) => c.kind !== "docs")) throw new KumuError(`${dir} に live で開けるもの（slides/v1 の kind: deck か canvas/v1 の JSON）がない。kumu live <deck.json|canvas.json> でファイルを渡す`);
  return found;
}

const ICON: Record<LiveCandidate["kind"], string> = {
  slides: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M12 16v4M8 20h8"/>',
  canvas: '<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="8" r="2.5"/><circle cx="9" cy="18" r="2.5"/><path d="M8.3 7.2 15.6 7.6M7 8.4l1.4 7.2M16.5 10l-5.6 6.4"/>',
  docs: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
};
const REVEAL = process.platform === "darwin" ? "Finder で開く" : process.platform === "win32" ? "エクスプローラーで開く" : "フォルダを開く";
const LABEL: Record<LiveCandidate["kind"], string> = { slides: "スライド", canvas: "Canvas", docs: "文書" };
const esc = (t: string) => t.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);

export function pickPage(candidates: LiveCandidate[], dir: string, error = ""): string {
  const cards = candidates.map((c, i) => {
    const off = !canOpenLive(c);
    return `<button class="card ${c.kind}" name="i" value="${i}"${off ? ' disabled aria-disabled="true"' : ""}>
<span class="icon" aria-hidden="true"><svg viewBox="0 0 24 24">${ICON[c.kind]}</svg></span>
<span class="body"><span class="title">${esc(c.title || c.file)}</span><span class="meta"><span class="file">${esc(c.file)}</span>${c.detail ? `<span>${esc(c.detail)}</span>` : ""}</span>${c.disabledReason ? `<span class="reason">${esc(c.disabledReason)}</span>` : ""}</span>
<span class="badge">${off ? (c.kind === "docs" ? "live 未対応" : "選択不可") : LABEL[c.kind]}</span></button>`;
  }).join("\n");
  return `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>kumu live — 開くファイルを選ぶ</title>
<style>
:root{color-scheme:light dark;--bg:#f5f6f8;--card:#fff;--line:#e3e6eb;--ink:#1c1f24;--sub:#6b7280;--slides:#2563eb;--canvas:#0d9488;--docs:#7c3aed}
@media (prefers-color-scheme:dark){:root{--bg:#121417;--card:#1b1e23;--line:#2c3037;--ink:#eceef1;--sub:#9aa1ac}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif}
main{width:min(560px,100% - 32px);padding:48px 0}
header{text-align:center;margin-bottom:28px}.brand{font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:var(--sub)}
h1{margin:6px 0 4px;font-size:24px;font-weight:700}.dir{display:inline-flex;align-items:center;gap:6px;max-width:100%;padding:3px 10px;border:0;border-radius:8px;background:none;color:var(--sub);font:inherit;font-size:13px;word-break:break-all;cursor:pointer}
.dir:hover{color:var(--ink);background:color-mix(in srgb,var(--sub) 12%,transparent)}.dir:focus-visible{outline:2px solid var(--slides);outline-offset:2px}
.dir svg{flex:none;width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linejoin:round}
.error{padding:12px 16px;border:1px solid var(--line);border-radius:12px;white-space:pre-wrap;overflow-wrap:anywhere}
form{display:flex;flex-direction:column;gap:12px}
.card{--c:var(--slides);display:flex;align-items:center;gap:16px;width:100%;padding:16px 18px;text-align:left;font:inherit;color:inherit;background:var(--card);border:1px solid var(--line);border-radius:16px;box-shadow:0 1px 2px rgb(0 0 0/.04);cursor:pointer;transition:transform .12s,box-shadow .12s,border-color .12s}
.card.canvas{--c:var(--canvas)}.card.docs{--c:var(--docs)}
.card:hover:not(:disabled){transform:translateY(-1px);border-color:var(--c);box-shadow:0 6px 18px rgb(0 0 0/.08)}
.card:focus-visible{outline:3px solid color-mix(in srgb,var(--c) 45%,transparent);outline-offset:2px}
.card:disabled{cursor:not-allowed;opacity:.55}
.icon{flex:none;display:grid;place-items:center;width:44px;height:44px;border-radius:12px;background:color-mix(in srgb,var(--c) 14%,transparent);color:var(--c)}
.icon svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.body{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}.title{font-weight:600;font-size:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.meta{display:flex;flex-wrap:wrap;gap:4px 12px;color:var(--sub);font-size:13px}.file{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.reason{color:var(--sub);font-size:13px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.badge{flex:none;display:flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:600;color:var(--c);background:color-mix(in srgb,var(--c) 12%,transparent)}
.card.loading{border-color:var(--c);box-shadow:0 0 0 3px color-mix(in srgb,var(--c) 18%,transparent);cursor:progress;opacity:1}
.card.loading .badge::before{content:"";width:12px;height:12px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:spin .7s linear infinite}
form.busy .card:not(.loading){opacity:.45}
@keyframes spin{to{transform:rotate(1turn)}}
@media (prefers-reduced-motion:reduce){.card.loading .badge::before{animation-duration:2s}}
</style>
<main><header><div class="brand">kumu live</div><h1>開くファイルを選ぶ</h1><button type="button" class="dir" title="${REVEAL}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg><span>${esc(dir)}</span><span class="sr">（${REVEAL}）</span></button></header>
${error ? `<p class="error" role="alert">開けませんでした。設定を確認するか、別のファイルを選んでください。\n${esc(error)}</p>` : ""}
<form method="post" action="/pick">
${cards}
</form></main>
<script>${SCRIPT}</script></html>`;
}

// 選んだカードにだけ読み込み中を出す。新しいサーバーは組み終えてから待ち受けるので、選択画面（閉じる間は 503）以外が答えるまで待って読み直す。
const SCRIPT = `document.querySelector(".dir").addEventListener("click",()=>fetch("/reveal",{method:"POST"}));const f=document.querySelector("form");f.addEventListener("submit",async e=>{e.preventDefault();const b=e.submitter;if(!b||f.classList.contains("busy"))return;
const badge=b.querySelector(".badge"),label=badge.textContent,cards=[...f.querySelectorAll(".card")],was=cards.map(c=>c.disabled);
f.classList.add("busy");b.classList.add("loading");b.setAttribute("aria-busy","true");badge.textContent="開いている…";cards.forEach(c=>c.disabled=true);
try{const r=await fetch("/pick",{method:"POST",body:new URLSearchParams({i:b.value})});if(!r.ok)throw 0}
catch{f.classList.remove("busy");b.classList.remove("loading");b.removeAttribute("aria-busy");badge.textContent=label;cards.forEach((c,i)=>c.disabled=was[i]);return}
for(;;){await new Promise(r=>setTimeout(r,300));try{const r=await fetch("/",{cache:"no-store"});if(r.status!==503){location.replace("/");return}}catch{}}});`;

/** 候補をブラウザーで選ばせ、選んだファイルと使ったポートを返す（ポートは閉じてから返す）。 */
export function pickInPage(candidates: LiveCandidate[], dir: string, port: number, open: boolean, error = ""): Promise<LiveCandidate & { port: number }> {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new KumuError("--port は 0〜65535 の整数にする");
  const page = pickPage(candidates, dir, error);
  return new Promise((done, fail) => {
    let picked = false, bound = port;
    const server = createServer((req, res) => {
      if (picked) { res.writeHead(503).end(); return; }
      try { checkLocalGuard(req, bound); }
      catch (e) { res.writeHead(liveErrorStatus(e)).end(); return; }
      // 開くのはこのフォルダだけ。パスは画面から受け取らない。
      if (req.method === "POST" && req.url === "/reveal") { openInOs(dir); res.writeHead(204).end(); return; }
      if (req.method === "POST" && req.url === "/pick") {
        let body = "";
        req.on("data", (d) => { body += d; }).on("end", () => {
          const chosen = candidates[Number(new URLSearchParams(body).get("i") ?? "x")];
          if (!chosen || !canOpenLive(chosen)) { res.writeHead(400).end(); return; }
          picked = true;
          res.writeHead(204, { connection: "close" }).end(() => {
            server.close(() => done({ ...chosen, port: bound }));
            server.closeAllConnections();
          });
        });
        return;
      }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(page);
    });
    server.on("error", fail);
    server.listen(port, "127.0.0.1", () => {
      bound = (server.address() as AddressInfo).port;
      const url = `http://127.0.0.1:${bound}/`, open_ = candidates.filter(canOpenLive);
      console.error(`${url} （live で開けるものが ${open_.length} つある。ページで選ぶ: ${open_.map((c) => c.file).join("・")}。kumu live <ファイル> で直接開くこともできる）`);
      if (open) openInOs(url);
    });
  });
}

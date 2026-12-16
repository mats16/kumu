// kumu live・kumu-docs live・選択画面が共有する Hono の土台。通信の確認、本文の上限、エラーから HTTP の状態への変換を 1 か所に置く。
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { validator } from "hono/validator";
import { KumuError } from "@kumu/core/errors";
import { AUTHOR_FIELDS } from "@kumu/core/author";
import { editableSettings, readConfig, uiSettings, saveSettings, type UiSettings } from "../../config.ts";
import { ConflictError, ForbiddenError } from "../../source-file.ts";
import { IMAGE_MB, MAX_IMAGES } from "../chat-images.ts";
import * as bundled from "../web.gen.ts";

export type LiveWeb = { readonly LIVE_JS: string; readonly LIVE_CSS: string; readonly revision?: string };

/** live の画面の CSP。画面は /assets から読み、書体は Google Fonts から読む（Canvas の画像の書き出しは書体を fetch する）。 */
export const CSP = "default-src 'none'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: https://api.iconify.design; connect-src 'self' https://fonts.gstatic.com";

/** 同じ API を外部 Agent と両言語のタブが使うため、応答時に表示言語を選ぶ。 */
export function liveError(en: string, ja: string, Type = KumuError) {
  return Object.assign(new Type(ja), { en });
}

/** 失敗を HTTP の状態コードに分ける。 */
export function errorStatus(e: unknown): number {
  return e instanceof ForbiddenError ? 403
    : e instanceof ConflictError ? 409
      : typeof (e as { httpStatus?: unknown }).httpStatus === "number" ? (e as { httpStatus: number }).httpStatus
        : e instanceof HTTPException ? e.status
          : e instanceof KumuError ? 400
            : 500;
}

/** DNS rebinding と別のサイトからの CSRF を防ぐ。すべてのルートの前に置く（ページと SSE もデッキの中身を返す）。 */
export function localGuard(port: () => number): MiddlewareHandler {
  return async (c, next) => {
    const p = port(), host = (c.req.header("host") ?? "").toLowerCase();
    if (host !== `127.0.0.1:${p}` && host !== `localhost:${p}`) throw new ForbiddenError(`許可されない Host ヘッダ: ${host}`);
    const origin = c.req.header("origin");
    if (!["GET", "HEAD"].includes(c.req.method) && origin !== undefined && ![`http://127.0.0.1:${p}`, `http://localhost:${p}`].includes(origin.toLowerCase()))
      throw new ForbiddenError(`許可されない Origin ヘッダ: ${origin}`);
    await next();
  };
}

/** 添付画像は base64 で送るので、チャットの本文だけ画像の分を加える。 */
const limit = (mb: number) => bodyLimit({ maxSize: mb * 1024 * 1024, onError: (c) => c.json({ error: `リクエスト本文が大きすぎる（上限 ${mb}MB）` }, 413) });

/** 通信の確認・本文の上限・エラーの変換を済ませた Hono。port は待ち受けたあとに決まるので、呼ぶたびに読む。 */
export function createLocalApp(port: () => number, refreshBrand: () => void, web: LiveWeb = bundled): Hono {
  const app = new Hono();
  app.use(localGuard(port));
  const normal = limit(2), chat = limit(2 + Math.ceil(MAX_IMAGES * IMAGE_MB * 4 / 3));
  app.use((c, next) => (/^\/api\/(slides|canvas|docs)\/chat$/.test(c.req.path) ? chat : normal)(c, next));
  app.onError((e, c) => {
    const status = errorStatus(e);
    const en = c.req.header("X-Kumu-Language") === "en";
    const message = e instanceof HTTPException && status === 400 ? (en ? "Invalid JSON body." : "JSON 本文が読めない")
      : en && "en" in e && typeof e.en === "string" ? e.en : e.message;
    return c.json({ error: message }, status as 400);
  });
  app.get("/api/settings", (c) => c.json(editableSettings(readConfig()), 200, { "cache-control": "no-store" }));
  app.post("/api/settings", jsonBody, async (c) => {
    const body = c.req.valid("json"), { language, author, copyright } = body;
    if (!Object.keys(body).length || Object.keys(body).some(k => !["language", "author", "copyright"].includes(k)))
      throw liveError("Specify language, author or copyright.", "language、author、copyright のいずれかを指定する");
    if (language !== undefined && language !== "ja" && language !== "en") throw liveError("Choose en or ja.", "言語は en か ja を指定する");
    if (author !== undefined && (!author || typeof author !== "object" || Array.isArray(author) || !Object.keys(author).length ||
      Object.entries(author).some(([key, value]) => !AUTHOR_FIELDS.some(k => k === key) || typeof value !== "string")))
      throw liveError("Enter name, role or company as text in author.", "author に name、role、company のいずれかを文字列で指定する");
    if (copyright !== undefined && typeof copyright !== "string") throw liveError("Enter copyright as text.", "コピーライトは文字列で指定する");
    await saveSettings({ ...(language && { language }), author, copyright });
    if (author !== undefined || copyright !== undefined) refreshBrand();
    return c.json({ ok: true });
  });
  if (web.revision !== undefined) app.get("/assets/revision", (c) => c.text(web.revision!, 200, { "cache-control": "no-store" }));
  app.get("/assets/live.js", (c) => c.body(web.LIVE_JS, 200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" }));
  app.get("/assets/live.css", (c) => c.body(web.LIVE_CSS, 200, { "content-type": "text/css; charset=utf-8", "cache-control": "no-store" }));
  app.notFound((c) => c.json({ error: c.req.header("X-Kumu-Language") === "en" ? `Unknown API: ${c.req.method} ${c.req.path}` : `未知の API: ${c.req.method} ${c.req.path}` }, 404));
  return app;
}

/** JSON の本文を受けるルートに付ける（オブジェクトだけを通す）。 */
export const jsonBody = validator("json", (value, c): Record<string, unknown> => {
  if (!/^application\/json/i.test(c.req.header("content-type") ?? "")) throw Object.assign(new KumuError("Content-Type は application/json を指定する"), { httpStatus: 415 });
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new KumuError("JSON 本文はオブジェクトで送る");
  return value as Record<string, unknown>;
});

/** 画面の殻を CSP つきで返す。アプリは /assets/live.js が #app に描く。data は画面が最初に読む JSON（選択画面の候補など）。 */
export function sendShell(c: Context, web: LiveWeb | undefined, title: string, data?: object, status = 200): Response {
  const ui = uiSettings();
  const language = ui.language ?? (/^ja(?:-|,|;|$)/i.test(c.req.header("accept-language") ?? "") ? "ja" : "en");
  return c.html(shell(title, { ...ui, language }, { ...data, devRevision: web?.revision }), status as 200, { "content-security-policy": CSP, "cache-control": "no-store" });
}

function shell(title: string, ui: UiSettings, data?: object): string {
  const esc = (t: string) => t.replace(/[<&]/g, (ch) => (ch === "<" ? "&lt;" : "&amp;"));
  const json = `<script type="application/json" id="kumu-boot">${JSON.stringify({ ui, ...data }).replace(/</g, "\\u003c")}</script>`;
  return `<!doctype html><html lang="${ui.language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><link rel="stylesheet" href="/assets/live.css"></head><body><div id="app"></div>${json}<script src="/assets/live.js"></script></body></html>`;
}

import { Hono, type Context } from "hono";
import { KumuError } from "@kumu/core/errors";
import { readJson } from "@kumu/core/fs";
import { ApiError, DriveConflictError, GoogleClient, LOGIN, needBrand } from "@kumu/google";
import { MissingIconError } from "@kumu/slides-google/google/icons";
import { MissingThemeCssError } from "@kumu/slides-core/theme";
import type { PreparedDeck } from "@kumu/slides-google/prepare-deck";
import { remoteOf } from "../../remote.ts";
import { today } from "../../runtime.ts";
import { applySlides, createSlides, planSlides, PublishImageError } from "../../slide-publish.ts";
import { ConflictError, ForbiddenError } from "../../source-file.ts";
import { jsonBody, liveError } from "./app.ts";

function validate(c: Context, body: Record<string, unknown>, keys: string[]) {
  if (!c.req.header("X-Kumu-Preview") || !c.req.header("Origin"))
    throw liveError("Publish from the local preview.", "ローカルのプレビューから操作してください", ForbiddenError);
  if (Object.keys(body).some(k => !keys.includes(k)))
    throw liveError(`Only these fields are allowed: ${keys.join(", ")}.`, `指定できる項目は ${keys.join("、")} だけです`);
}

const googleChanged = () => liveError("Update stopped because of edits or comments in Google Slides. Some changes may already be applied. Check the presentation, then reopen the publish dialog.",
  "Google スライドの変更やコメントにより更新を停止しました。一部の変更は反映済みの可能性があります。スライドを確認し、公開画面を開き直してください。", ConflictError);

// OAuth の応答や認証ファイルの解析エラーには秘密情報が含まれうる。
async function withGoogle<T>(client: GoogleClient, run: () => Promise<T>) {
  try { await client.token(); }
  catch {
    throw liveError(`Google sign-in failed. Check your credentials or run\n${LOGIN}`, `Google に認証できません。認証情報を確認するか、次を実行してください。\n${LOGIN}`);
  }
  try { return await run(); }
  catch (e) {
    if (e instanceof PublishImageError) throw liveError(`Could not prepare local image “${e.file}”. Check read access to the image and write access and free space in the temporary folder.`, `手元の画像「${e.file}」を公開用に準備できません。画像の読み取り権限と一時フォルダの空き容量・書き込み権限を確認してください。`);
    if (e instanceof MissingIconError) throw liveError(`Icon not found: ${e.icon}. Check its name at https://icon-sets.iconify.design/.`, `アイコンがない: ${e.icon}。名前は https://icon-sets.iconify.design/ で探す`);
    if (e instanceof MissingThemeCssError) throw liveError(e.message, "保存先のスライドには部品の CSS が必要です。theme に元の CSS を戻すか、theme_file または --theme-dir でスタイルシートを指定してください。");
    if (e instanceof DriveConflictError) throw googleChanged();
    // CLI の KumuError にも Drive の応答本文を含むものがある。
    if (e instanceof KumuError && "en" in e) throw e;
    const status = e instanceof ApiError && /^(\d{3}) /.exec(e.message)?.[1];
    if (status === "401" || status === "403") throw liveError(
      `Google denied access (${status}). Check Drive and Slides permissions and the quota project. Run kumu doctor --online to check authentication.`,
      `Google にアクセスできません（${status}）。Drive と Slides の権限、割り当てプロジェクトを確認してください。認証の確認は kumu doctor --online で行えます。`);
    if (status === "404") throw liveError("Check the Drive folder or presentation and its permissions.", "Drive のフォルダまたはスライドの保存先とアクセス権を確認してください。");
    if (status) throw liveError("Google request failed. Check Drive before trying again.", "Google との通信に失敗しました。再試行の前に Drive で結果を確認してください。");
    throw liveError("Publishing failed. Check the preview and Drive before trying again.", "公開に失敗しました。再試行の前にプレビューと Drive で結果を確認してください。");
  }
}

export function publishApi(file: string, options: { client?: GoogleClient },
  source: () => { revision: string; input: PreparedDeck; error?: string }, rebuild: () => Promise<void>) {
  function prepare(revision: unknown) {
    const checkSource = () => {
      let current: ReturnType<typeof source>;
      try { current = source(); }
      catch {
        throw liveError("Could not read the local deck. Check the preview and reopen the publish dialog.",
          "手元の原稿を読み込めません。プレビューを確認して公開画面を開き直してください。", ConflictError);
      }
      if (current.error || current.revision !== revision)
        throw liveError("The deck changed. Reopen the publish dialog.", "原稿が変わりました。プレビューを確認して公開画面を開き直してください。", ConflictError);
      try { needBrand(current.input.themeCtx.copyright); }
      catch { throw liveError("Set a company or copyright notice in Settings before publishing.", "公開するには設定で会社名か著作権表示を指定してください。"); }
      return current;
    };
    const { input } = checkSource();
    const data = readJson(file, input.meta.fs);
    if (data?.kind !== "deck") throw liveError("Open a deck to publish.", "公開するには deck.json を開いてください。");
    const fileId = remoteOf(file, data)?.google?.fileId;
    // 長時間動かす live では、操作ごとに ADC からトークンを取り直す。
    return { fileId, name: data.name, client: options.client ?? new GoogleClient(), preview: { input, checkSource } };
  }

  return new Hono()
    .post("/plan", jsonBody, async c => {
      const body = c.req.valid("json");
      validate(c, body, ["revision"]);
      const o = prepare(body.revision);
      if (!o.fileId) {
        const name = String(o.name || "Untitled");
        return c.json({ kind: "new" as const, name: /^\d{8}_/.test(name) ? name : today().replaceAll("-", "") + "_" + name });
      }
      const { plan, googleRevision } = await withGoogle(o.client, () => planSlides(file, o));
      if (!googleRevision) throw liveError("Check your edit access to Google Slides.", "Google スライドの編集権限を確認してください。");
      return c.json({ kind: "apply" as const, title: plan.title, url: plan.url, rebuild: plan.rebuild.length, remove: plan.remove,
        googleRevision, moves: plan.moves, theme: plan.theme.length ? o.preview.input.theme : null, description: plan.description !== undefined,
        // ノートの差分は移動前の位置で比較した値。構成を変えるときは同期の有無だけを伝える。
        notes: plan.moves || plan.remove || plan.rebuild.length ? null : plan.notes?.length ?? null,
        screen: plan.screen, composer: plan.composer });
    })
    .post("/", jsonBody, async c => {
      const body = c.req.valid("json");
      validate(c, body, body.action === "new" ? ["revision", "action", "name", "folder"] : ["revision", "action", "googleRevision"]);
      const o = prepare(body.revision);
      if (body.action === "new" && !o.fileId) {
        const name = typeof body.name === "string" ? body.name.trim() : "";
        const value = typeof body.folder === "string" ? body.folder.trim() : "";
        const folder = /^https:\/\/drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([\w-]+)\/?(?:[?#].*)?$/.exec(value)?.[1] ?? value;
        if (!/^\d{8}_.+/.test(name)) throw liveError("Start the name with YYYYMMDD_ followed by a title.", "名前は YYYYMMDD_ の後にタイトルを入力してください。");
        if (!/^[\w-]+$/.test(folder)) throw liveError("Enter a Drive folder URL or ID.", "Drive フォルダの URL か ID を入力してください。");
        const { made, linked } = await withGoogle(o.client, () => createSlides(file, folder, name, o));
        if (linked) await rebuild();
        return c.json({ url: made.url, fileId: made.presentationId, linked });
      }
      if (body.action !== "apply" || !o.fileId) throw liveError("Check the destination and reopen the dialog.", "保存先を確認して公開画面を開き直してください。", ConflictError);
      if (typeof body.googleRevision !== "string" || !body.googleRevision) throw googleChanged();
      const result = await withGoogle(o.client, () => applySlides(file, {
        ...o, checkRevision: revision => { if (revision !== body.googleRevision) throw googleChanged(); },
      }));
      return c.json({ url: result.url, fileId: result.presentationId, linked: true });
    });
}

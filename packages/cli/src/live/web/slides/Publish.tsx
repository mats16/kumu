import type { InferResponseType } from "hono/client";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, Spinner, tr } from "@kumu/ui";
import { call, useApi } from "../api.ts";

export function PublishButton({ revision, disabled }: { revision?: string; disabled: boolean }) {
  // 公開中にファイルが差し替わっても、開いた画面には送信結果を残す。
  const [opened, setOpened] = useState<string>();
  const label = tr("Publish to Google Slides", "Google スライドに公開");
  return <>
    {revision && <Button class="live-publish-button" title={label} aria-label={label} aria-haspopup="dialog" disabled={disabled} onClick={() => setOpened(revision)}>
      <Icon d="M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6" /><span>{tr("Publish", "公開")}</span>
    </Button>}
    {opened && <PublishDialog revision={opened} stale={disabled || revision !== opened} close={() => setOpened(undefined)} />}
  </>;
}

function PublishDialog({ revision, stale, close }: { revision: string; stale: boolean; close(): void }) {
  const api = useApi().slidesApi.publish;
  const dialog = useRef<HTMLDialogElement>(null);
  type Plan = InferResponseType<typeof api.plan.$post>;
  const [plan, setPlan] = useState<Plan>();
  const [result, setResult] = useState<InferResponseType<typeof api.$post>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const blocked = plan?.kind === "apply" && (plan.screen.length > 0 || !!plan.composer);
  const closeOnly = !!result || blocked || stale || (!plan && !!error);
  useLayoutEffect(() => {
    dialog.current!.showModal();
    call<Plan>(api.plan.$post({ json: { revision } })).then(setPlan, e => setError(e.message));
  }, []);

  async function publish(form: HTMLFormElement) {
    if (!plan || busy || closeOnly) return;
    const fields = new FormData(form);
    const target = plan.kind === "new" ? { name: fields.get("name"), folder: fields.get("folder") || "root" } : { googleRevision: plan.googleRevision };
    setBusy(true);
    setError("");
    try { setResult(await call(api.$post({ json: { revision, action: plan.kind, ...target } }))); }
    catch (e) {
      if (plan.kind === "apply") setPlan(undefined);
      setError((e as Error).message);
    }
    finally { setBusy(false); }
  }

  return <dialog class="live-dialog live-publish kumu-light" ref={dialog} aria-labelledby="publish-title"
    onClose={close} onKeyDown={e => e.stopPropagation()} onCancel={e => { if (busy) e.preventDefault(); }}>
    <form onSubmit={e => { e.preventDefault(); void publish(e.currentTarget); }}>
      <h2 id="publish-title">{tr("Publish to Google Slides", "Google スライドに公開")}</h2>
      {result ? <>
        <div role="status">{plan?.kind === "new" ? tr("Presentation created.", "スライドを作成しました。") : tr("Presentation updated.", "スライドを更新しました。")}</div>
        <a href={result.url} target="_blank" rel="noopener noreferrer">{tr("Open in Google Slides", "Google スライドで開く")} ↗</a>
        {!result.linked && <div role="alert">{tr("Could not save the new file ID. Check remote.google.fileId before publishing again. The new ID is ",
          "保存先を記録できませんでした。次の公開前に原稿の remote.google.fileId を確認してください。作成したファイルの ID は ")}<code>{result.fileId}</code></div>}
      </> : <>
        {!plan && !error && <Spinner>{tr("Checking destination…", "保存先を確認中…")}</Spinner>}
        {plan?.kind === "new" && <>
          <label>{tr("Presentation name", "スライド名")}<input name="name" required pattern="[0-9]{8}_.+" title="YYYYMMDD_Title" defaultValue={plan.name} disabled={busy} /></label>
          <label>{tr("Drive folder URL or ID", "Drive フォルダの URL または ID")}<input name="folder" placeholder={tr("My Drive", "マイドライブ直下")} disabled={busy} /></label>
          <div>{tr("The destination is saved in the deck. Future publishes update this presentation.", "作成したファイルの ID を原稿に保存し、次回から同じスライドを更新します。")}</div>
        </>}
        {plan?.kind === "apply" && <>
          <a href={plan.url} target="_blank" rel="noopener noreferrer">{plan.title || plan.url} ↗</a>
          <div>{tr(`Build ${plan.rebuild} slides and remove ${plan.remove} existing slides, including replacements.`,
            `${plan.rebuild} 枚を作成し、差し替え分を含む既存の ${plan.remove} 枚を削除します。`)}</div>
          <div>
            {plan.moves > 0 && <div>{tr(`Move ${plan.moves} slides.`, `${plan.moves} 枚を移動します。`)}</div>}
            {plan.notes === null ? <div>{tr("Sync speaker notes with the new slide order.", "新しいページ構成に合わせてスピーカーノートを反映します。")}</div>
              : plan.notes > 0 && <div>{tr(`Speaker notes differ on ${plan.notes} slides.`, `${plan.notes} 枚でスピーカーノートが異なります。`)}</div>}
            {plan.theme && <div>{tr(`Use the preview theme (${plan.theme}).`, `プレビューのテーマ（${plan.theme}）を反映します。`)}</div>}
            {plan.description && <div>{tr("Set the Drive description.", "Drive の説明を設定します。")}</div>}
          </div>
          {plan.screen.length > 0 && <div role="alert">{tr("Update blocked. Check edits and unresolved comments in Google Slides.", `${plan.screen.join("、")}ため、更新を停止しました。Google スライドで確認してください。`)}</div>}
          {plan.composer && <div role="alert">{tr(`Update blocked. This presentation uses the ${plan.composer.from} composer.`,
            `保存時の composer（${plan.composer.from}）と異なるため、更新を停止しました。`)}</div>}
        </>}
        {plan && !blocked && <small>{tr("Publishes the entire saved deck. Sharing settings stay unchanged.", "保存済みの原稿全体を反映します。共有設定は変更しません。")}</small>}
        {!busy && (error || stale) && <div role="alert">{error || tr("The deck changed. Reopen this dialog.", "原稿が変わりました。公開画面を開き直してください。")}</div>}
      </>}
      <footer>
        <Button disabled={busy} onClick={() => dialog.current!.close()}>{closeOnly ? tr("Close", "閉じる") : tr("Cancel", "キャンセル")}</Button>
        {plan && !closeOnly && <Button primary type="submit" disabled={busy}>
          {busy ? tr("Publishing…", "公開中…") : plan.kind === "new" ? tr("Create", "作成") : tr("Update", "更新")}
        </Button>}
      </footer>
    </form>
  </dialog>;
}

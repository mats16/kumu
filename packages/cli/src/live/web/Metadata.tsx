import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, tr } from "@kumu/ui";
import type { Session } from "../server/preview.ts";
import { call } from "./api.ts";

export function Metadata({ session, close }: { session: Session; close(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [initial] = useState(session.metadata!);
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useLayoutEffect(() => { dialog.current!.showModal(); }, []);
  async function save() {
    setSaving(true);
    try {
      await call(fetch(`/api${location.pathname}/metadata`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Kumu-Preview": session.previewId, "X-Kumu-Language": document.documentElement.lang },
        body: JSON.stringify({ hash: initial.hash, name, description }),
      }));
      dialog.current?.close();
    } catch (e) { setError((e as Error).message); setSaving(false); }
  }
  return <dialog ref={dialog} class="live-dialog kumu-light" aria-labelledby="metadata-heading"
    onClick={(e) => { if (!saving && e.target === e.currentTarget) e.currentTarget.close(); }}
    onClose={close} onCancel={(e) => { if (saving) e.preventDefault(); }} onKeyDown={(e) => e.stopPropagation()}>
    <form onSubmit={(e) => { e.preventDefault(); if (!saving) void save(); }}>
      <h2 id="metadata-heading">{tr("Edit file details", "ファイル情報を編集")}</h2>
      <label>{tr("Name", "名前")}<input autoFocus required={!!initial.name.trim()} disabled={saving} value={name} onInput={(e) => setName(e.currentTarget.value)} /></label>
      <label>{tr("Description", "説明")}<textarea rows={4} disabled={saving} value={description} onInput={(e) => setDescription(e.currentTarget.value)} /></label>
      {error && <div role="alert">{error}</div>}
      <footer>
        <Button disabled={saving} onClick={() => dialog.current!.close()}>{tr("Cancel", "キャンセル")}</Button>
        <Button primary type="submit" disabled={saving || (!name.trim() && name !== initial.name)}>{saving ? tr("Saving…", "保存中…") : tr("Save", "保存")}</Button>
      </footer>
    </form>
  </dialog>;
}

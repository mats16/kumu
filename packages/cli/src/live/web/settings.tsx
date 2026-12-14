import { defaultCopyright } from "@kumu/core/copyright";
import { createContext } from "preact";
import { useContext, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, IconButton, tr } from "@kumu/ui";
import type { Author } from "@kumu/core/author";
import type { editableSettings, UiSettings } from "../../config.ts";
import { call } from "./api.ts";

export const Settings = createContext<{
  ui: UiSettings;
  saving: boolean;
  save(change: UiSettings, write: () => Promise<unknown>): Promise<boolean>;
  open(): void;
}>({ ui: {}, saving: false, async save() { return false; }, open() {} });

export function SettingsButton({ disabled }: { disabled?: boolean }) {
  const { open, saving } = useContext(Settings);
  return <IconButton class="live-settings-button" label={tr("Settings", "設定")} aria-haspopup="dialog"
    disabled={disabled || saving} onClick={open}
    d="M10 2h4l.5 2.4 2 .9 2-1.3 2 2-1.3 2 .9 2 2.4.5v3l-2.4.5-.9 2 1.3 2-2 2-2-1.3-2 .9L14 22h-4l-.5-2.4-2-.9-2 1.3-2-2 1.3-2-.9-2-2.4-.5v-3l2.4-.5.9-2-1.3-2 2-2 2 1.3 2-.9zM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0" />;
}

type Defaults = ReturnType<typeof editableSettings>;

export function SettingsDialog({ close, error }: { close(): void; error: string }) {
  const { ui, saving, save } = useContext(Settings);
  const dialog = useRef<HTMLDialogElement>(null);
  const [initial, setInitial] = useState<Defaults>();
  const [author, setAuthor] = useState<Author>({});
  const [copyright, setCopyright] = useState<string>();
  const [help, setHelp] = useState(false);
  const [failure, setFailure] = useState("");
  const fields = [["name", tr("Author name", "氏名")], ["role", tr("Role", "役職")], ["company", tr("Company", "会社名")]] as const;
  useLayoutEffect(() => {
    dialog.current!.showModal();
    call<Defaults>(fetch("/api/settings")).then(setInitial, e => setFailure(e.message));
  }, []);
  async function submit(form: HTMLFormElement) {
    if (!initial || saving) return;
    const data = new FormData(form);
    const language = data.get("language") === "ja" ? "ja" : "en";
    const changed: Author = {};
    for (const [key] of fields) if (author[key] !== undefined && author[key] !== initial.author[key]) changed[key] = author[key];
    const change = {
      ...(language !== (initial.language ?? ui.language) && { language }),
      ...(Object.keys(changed).length && { author: changed }),
      ...(copyright !== undefined && copyright !== initial.copyright && { copyright }),
    };
    if (!Object.keys(change).length) return dialog.current?.close();
    const ok = await save({ language }, () => call(fetch("/api/settings", {
      method: "POST", headers: { "Content-Type": "application/json", "X-Kumu-Language": document.documentElement.lang },
      body: JSON.stringify(change),
    })));
    if (ok) dialog.current?.close();
  }
  return <dialog class="live-settings kumu-light" ref={dialog} aria-labelledby="settings-title" onClose={close}
    onClick={e => {
      if (saving || e.target !== e.currentTarget) return;
      const { left, right, top, bottom } = e.currentTarget.getBoundingClientRect();
      if (e.clientX < left || e.clientX >= right || e.clientY < top || e.clientY >= bottom) e.currentTarget.close();
    }}
    onCancel={e => { if (saving) e.preventDefault(); }} onKeyDown={e => e.stopPropagation()}>
    <form onSubmit={e => { e.preventDefault(); void submit(e.currentTarget); }}>
      <h2 id="settings-title">{tr("Settings", "設定")}</h2>
      {initial && <>
        <label>{tr("Interface language", "表示言語")}
          <select name="language" disabled={saving}>
            <option value="en" lang="en">English</option>
            <option value="ja" lang="ja" selected={(initial.language ?? ui.language) === "ja"}>日本語</option>
          </select>
        </label>
        <div class="live-author">
          {fields.map(([key, label]) => <label key={key}>{label}
            <textarea rows={1} name={key} value={author[key] ?? initial.author[key]} disabled={saving}
              placeholder={key === "company" ? "Example, Inc." : undefined}
              onInput={e => setAuthor({ ...author, [key]: e.currentTarget.value })} />
          </label>)}
        </div>
        <div class="live-copyright">
          <div>
            <label for="copyright">{tr("Copyright", "コピーライト")}</label>
            <IconButton label={tr("Copyright help", "コピーライトのヘルプ")} size={16}
              d="M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v6M12 7v.5"
              aria-expanded={help} aria-controls="copyright-help" onClick={() => setHelp(!help)} />
          </div>
          <small id="copyright-help" hidden={!help}>{tr("Leave blank to generate a notice from the company name for slides and documents. --copyright and KUMU_COPYRIGHT take precedence.",
            "空欄にすると会社名からスライドと文書の著作権表示を自動生成します。--copyright と KUMU_COPYRIGHT が優先されます。")}</small>
          <textarea rows={2} id="copyright" name="copyright" defaultValue={initial.copyright} onInput={e => setCopyright(e.currentTarget.value)} placeholder={defaultCopyright((author.company ?? initial.author.company).trim() || "Example, Inc.")} disabled={saving} />
        </div>
      </>}
      {(failure || error) && <div role="alert">{failure || error}</div>}
      <footer>
        <Button disabled={saving} onClick={() => dialog.current?.close()}>{tr("Cancel", "キャンセル")}</Button>
        <Button primary type="submit" disabled={!initial || saving}>{tr("Save", "保存")}</Button>
      </footer>
    </form>
  </dialog>;
}

// kumu live をファイルなしで呼んだときの選択画面。
import { useContext, useEffect, useRef, useState } from "preact/hooks";
import { Icon, SERVICE_ICON, tr } from "@kumu/ui";
import { SettingsButton, Settings } from "../settings.tsx";
import type { PickData } from "../../server/pick.ts";

const FOLDER = "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z";

export function PickApp({ pick: initial }: PickData) {
  const { saving } = useContext(Settings);
  const [pick, setPick] = useState(initial);
  const LABEL = { slides: tr("Slides", "スライド"), canvas: "Canvas", docs: tr("Document", "文書") };
  const reveal = pick.platform === "darwin" ? tr("Show in Finder", "Finder に表示") : pick.platform === "win32" ? tr("Open in File Explorer", "エクスプローラーで開く") : tr("Open folder", "フォルダを開く");
  document.title = tr("kumu live — Open a file", "kumu live — 開くファイルを選ぶ");
  const [draft, setDraft] = useState(initial.query);
  const pending = useRef<AbortController | null>(null);
  const term = pick.query.normalize().toLowerCase();
  const matches = (name: string) => name.normalize().toLowerCase().includes(term);
  const folders = pick.folders.filter(matches);
  const files = pick.candidates.filter((c) => !c.create);
  const actions = pick.candidates.filter((c) => c.create);
  const parts = pick.dir ? pick.dir.split("/") : [];
  const href = (path: string) => path ? "./?dir=" + encodeURIComponent(path) : "./";
  const [opening, setOpening] = useState<string>();
  const [error, setError] = useState("");
  useEffect(() => {
    const refresh = (e: PageTransitionEvent) => { if (e.persisted) location.reload(); };
    window.addEventListener("pageshow", refresh);
    return () => { window.removeEventListener("pageshow", refresh); pending.current?.abort(); };
  }, []);
  function searchFolder(query: string) {
    setDraft(query);
    setError("");
    pending.current?.abort();
    const request = pending.current = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const r = await fetch(location.pathname + "search?" + new URLSearchParams({ dir: initial.dir, q: query }), { signal: request.signal });
        const data = await r.json();
        if (!r.ok) throw new Error(data.error);
        if (!request.signal.aborted) setPick(data);
      } catch (e) { if (!request.signal.aborted) setError((e as Error).message); }
    }, 250);
    request.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  }
  async function open(id: string): Promise<void> {
    if (opening !== undefined) return;
    pending.current?.abort();
    setDraft(pick.query);
    setOpening(id);
    try {
      const r = await fetch(location.pathname + "pick" + location.search, { method: "POST", body: new URLSearchParams({ id, q: pick.query, language: document.documentElement.lang }) });
      const data = await r.json();
      if (data.pick) setPick(data.pick);
      if (!r.ok) throw new Error(data.error);
      location.assign(data.path);
    } catch (e) { setError((e as Error).message); setOpening(undefined); }
  }
  const filenames = (c: typeof pick.candidates[number]) => [c.file, ...Object.values(c.create ?? {})].join("\n");
  function card(c: typeof pick.candidates[number]) {
    const title = c.create ? LABEL[c.kind] : c.title || c.file;
    const detail = c.create ? undefined : c.kind === "docs" ? c.subtitle : c.kind === "canvas"
      ? tr(`${c.nodeCount} node${c.nodeCount === 1 ? "" : "s"}`, `${c.nodeCount} ノード`)
      : tr(`${c.pageCount} page${c.pageCount === 1 ? "" : "s"}`, `${c.pageCount} ページ`);
    const loading = opening === c.id;
    const badge = c.create ? <Icon d="M5 12h14M12 5v14" /> : LABEL[c.kind];
    const disabled = !!c.incompatible || saving || opening !== undefined;
    const style = `pick-card pick-${c.kind}${loading ? " pick-loading" : ""}`;
    const content = <>
      <span class="pick-icon"><Icon d={SERVICE_ICON[c.kind]} size={c.create ? 21 : 24} /></span>
      <span class="pick-body">
        <span class="pick-title">{title}</span>
        {!c.create && <span class="pick-meta"><span class="pick-file">{c.file}</span>{detail && <span>{detail}</span>}</span>}
        {c.snippet && <span class="pick-snippet">{c.page && `p${c.page} · `}{c.snippet}</span>}
        {c.incompatible && <span class="pick-reason">{c.incompatible.join(", ")} {tr("unavailable for this format", "はこの形式では使えません")}</span>}
      </span>
      <span class="pick-badge">{loading ? (c.create ? tr("Creating…", "作成中…") : tr("Opening…", "開いている…")) : c.incompatible ? tr("Unavailable", "選択不可") : badge}</span>
    </>;
    if (!c.create && !disabled) return <a key={c.id} class={style} href={c.href} onClick={e => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      void open(c.id);
    }}>{content}</a>;
    return <button key={c.id} type="button" title={c.create ? filenames(c) : undefined}
      aria-label={c.create && !loading && !c.incompatible ? tr(`Create ${title}`, `${title}を作成`) : undefined}
      class={style} disabled={disabled} aria-busy={loading || undefined} onClick={() => void open(c.id)}>{content}</button>;
  }
  async function revealFolder() {
    try {
      const response = await fetch(location.pathname + "reveal" + location.search, { method: "POST" });
      if (!response.ok) throw new Error((await response.json()).error);
    } catch (e) { setError((e as Error).message); }
  }
  const busy = saving || opening !== undefined;
  const search = tr("Search this folder and subfolders", "このフォルダとサブフォルダを検索");
  return (
    <main class="kumu-light pick">
      <header>
        <strong>kumu</strong>
        <label class="pick-search">
          <Icon d="M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0zm-2 5 6 6" size={18} />
          <input type="search" aria-label={search} placeholder={search} value={draft} disabled={busy} onInput={(e) => searchFolder(e.currentTarget.value)} />
        </label>
        <a href={location.pathname + "workflows" + location.search} target="_blank" rel="noopener">{tr("Workflows", "ワークフロー")}</a>
        <SettingsButton disabled={busy} />
      </header>
      <aside>
        <h2>{tr("Create new", "新規作成")}</h2>
        <div class="pick-actions">{actions.map(card)}</div>
        <details class="pick-names">
          <summary>{tr("Planned filenames", "作成するファイル名")}</summary>
          {actions.map((c) => <div key={c.id}>{LABEL[c.kind]}<div class="pick-file">{filenames(c)}</div></div>)}
        </details>
      </aside>
      <div class="pick-content">
        <div class="pick-toolbar">
          <nav aria-label={tr("Folder path", "フォルダの階層")}>
            {[pick.root, ...parts].map((name, i) => (
              i === parts.length ? <h1 key={i}>{name}</h1> :
                <a key={i} href={busy ? undefined : href(parts.slice(0, i).join("/"))}>{name}<Icon d="m9 6 6 6-6 6" size={16} /></a>
            ))}
          </nav>
          <button type="button" class="pick-dir" title={reveal} aria-label={reveal} onClick={revealFolder}>
            <Icon d="M13 4h7v7m0-7L10 14M9 5H4v15h15v-5" size={17} /><span>{reveal}</span>
          </button>
        </div>
        {error && <p class="pick-error" role="alert">{error}</p>}
        <section>
          <h2>{tr("Name", "名前")}</h2>
          {folders.length || files.length ? <div class="pick-list">
            {folders.map((name) =>
              <a class="pick-card pick-folder" key={name} title={name} href={busy ? undefined : href([...parts, name].join("/"))}>
                <span class="pick-icon"><Icon d={FOLDER} size={24} fill /></span>
                <span class="pick-title">{name}</span>
              </a>)}
            {files.map(card)}
          </div> :
            <p class="pick-empty">{term ? tr("No matching files or folders", "一致するファイルやフォルダはありません") :
              tr("No kumu files in this folder", "このフォルダに kumu の原稿はありません")}</p>}
        </section>
      </div>
    </main>
  );
}

// 原稿と、組むときに読んだファイルの変更を見張り、組み直しを直列に回す。
import { existsSync, realpathSync, statSync, watch, type FSWatcher } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { serializedRebuild } from "../../rebuild.ts";

export type Built<T> = { value: T; error: "" } | { value: undefined; error: string };

/** file のフォルダと、build が read に入れたファイルを見張る。保存のたびに build し直し、結果を onBuild に渡す（失敗も渡す）。
 * rejectInitialBuildError なら、最初の失敗で見張りを止めて投げる。 */
export async function watchBuild<T>(o: { file: string; build: (read: Set<string>) => Promise<T>; onBuild: (r: Built<T>) => void; rejectInitialBuildError?: boolean }) {
  const file = resolve(o.file), root = dirname(file);
  let closed = false;
  let read = new Set<string>(), timer: ReturnType<typeof setTimeout> | null = null;
  const extra = new Set<string>();
  const watching = new Map<string, { watcher: FSWatcher; id: string; recursive: boolean }>();
  const look = (dir: string, recursive: boolean): void => {
    if (closed) return;
    // まだないフォルダの作成も拾い、src を直すだけでエラーから復帰する
    while (!existsSync(dir)) { dir = dirname(dir); recursive = true; }
    const st = statSync(dir, { bigint: true }), id = `${st.dev}:${st.ino}`, previous = watching.get(dir);
    if (previous?.id === id && (previous.recursive || !recursive)) return;
    previous?.watcher.close();
    // 保存で入れ替わるファイルは見張りが外れるので、フォルダを見張ってパスで選ぶ
    const watcher = watch(dir, { recursive }, (_, f) => {
      const p = f ? join(dir, String(f)) : "";
      if (f && ![...read, ...extra].some((src) => src === p || src.startsWith(p + sep))) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(make, 150);
    });
    watching.set(dir, { watcher, id, recursive });
  };
  const dependencies = (paths: Iterable<string>, into = read): void => {
    // リンクの付け替えと実体の編集の両方を拾う。まだない参照先は、書いたパスのまま見張る。
    for (const path of [...paths]) {
      const refs = new Set([path]);
      try { refs.add(realpathSync.native(path)); } catch { /* 欠落・不正な参照先も修復を待つ */ }
      for (const p of refs) {
        into.add(p);
        const r = relative(root, p);
        if (r.startsWith(".." + sep) || isAbsolute(r)) {
          const dir = dirname(p);
          look(dir, false);
          // フォルダ入れ替え用の補助監視に権限がなくても、読める src の表示・監視は続ける
          try { look(dirname(dir), false); } catch { /* 補助監視は任意 */ }
        }
      }
    }
  };
  let last: Built<T> | undefined;
  const make = serializedRebuild(async () => {
    // 非同期の描画を待つ間にも保存されるので、読み始める時点で監視する。
    const attempted = new class extends Set<string> {
      override add(p: string): this {
        if (!this.has(p)) { super.add(p); dependencies([p]); }
        return this;
      }
    }();
    try {
      const value = await o.build(attempted);
      read = new Set(attempted);
      dependencies(read);
      last = { value, error: "" };
    } catch (e) {
      dependencies(read);
      const message = e instanceof Error ? e.message : String(e ?? "");
      last = { value: undefined, error: message || "描画に失敗した。原稿と設定を確認して保存し直す" };
    }
    o.onBuild(last);
  });
  const close = (): void => {
    closed = true;
    if (timer) clearTimeout(timer);
    for (const { watcher } of watching.values()) watcher.close();
  };
  try {
    look(root, true);
    await make();
    if (o.rejectInitialBuildError && last?.error) throw new KumuError(last.error);
  } catch (e) {
    close();
    throw e;
  }
  // 比較案の参照先は原稿の再描画をまたいで、案を閉じるまで見張る。
  const watchFiles = (paths: Iterable<string>) => {
    extra.clear();
    dependencies(paths, extra);
  };
  return { rebuild: make, watchFiles, close };
}

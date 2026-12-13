/** SVG のページ内リンクは #p1 から始まる。表示 API は 0 から数える。 */
export function pageFromHash(hash = location.hash): number | undefined {
  const m = /^#p(\d+)$/.exec(hash);
  return m ? Number(m[1]) - 1 : undefined;
}

export function replacePageHash(index: number): void {
  const hash = `#p${index + 1}`;
  if (location.hash === hash) return;
  const url = new URL(location.href);
  url.hash = hash;
  history.replaceState(history.state, "", url.href);
}

/** URL をホストが使うときは、この表示の中のページリンクだけを直接処理する。 */
export function listenPageLinks(root: HTMLElement, syncHash: boolean, show: (index: number) => void, signal: AbortSignal): void {
  if (syncHash) {
    window.addEventListener("hashchange", () => {
      const page = pageFromHash();
      if (page !== undefined) show(page);
    }, { signal });
  }
  root.addEventListener("click", (event) => {
    if (event.defaultPrevented || !(event.target instanceof Element)) return;
    const href = event.target.closest("a[href]")?.getAttribute("href");
    if (!href) return;
    const page = pageFromHash(href);
    if (typeof page !== "number") return;
    event.preventDefault();
    if (syncHash) location.hash = href;
    else show(page);
  }, { signal });
}

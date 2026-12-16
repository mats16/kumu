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
  function follow(event: MouseEvent) {
    if (event.defaultPrevented || !(event.target instanceof Element)) return;
    const link = event.composedPath().find((e):e is Element=>e instanceof Element && e.matches("a[href]"));
    const href = link?.getAttribute("href");
    if (!link || !href) return;
    const page = pageFromHash(href);
    if (typeof page !== "number") return;
    if (syncHash && (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) {
      // base があっても現在の文書を開く。別タブなどの操作はブラウザーに任せる。
      const destination = new URL(href, location.href).href;
      link.setAttribute("href", destination);
      setTimeout(() => { if (link.getAttribute("href") === destination) link.setAttribute("href", href); }, 0);
      return;
    }
    event.preventDefault();
    if (syncHash) location.hash = href;
    else show(page);
  }
  root.addEventListener("click", follow, { signal });
  if (syncHash) root.addEventListener("auxclick", follow, { signal });
}

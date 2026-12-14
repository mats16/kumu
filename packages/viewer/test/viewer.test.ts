import { expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import type { mountViewer, mountDocumentViewer, Renderer } from "../src/viewer.ts";

const CHROME = process.env.KUMU_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

async function inBrowser(run: (mount: typeof mountViewer, mountDocument: typeof mountDocumentViewer) => void | Promise<void>, chromeArgs: string[] = []): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "kumu-viewer-"));
  try {
    const bundle = await Bun.build({ entrypoints: [join(import.meta.dir, "../src/viewer.ts")], target: "browser", format: "esm" });
    if (!bundle.success) throw new Error(bundle.logs.map(String).join("\n"));
    const module = `data:text/javascript;base64,${Buffer.from(await bundle.outputs[0]!.text()).toString("base64")}`;
    const css = await Bun.build({ entrypoints: [join(import.meta.dir, "../src/viewer.css")] }); // SDK の利用者と同じく viewer.css を読む
    if (!css.success) throw new Error(css.logs.map(String).join("\n"));
    const html = join(dir, "index.html");
    writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>${await css.outputs[0]!.text()}</style><div id="root"></div><script type="module">
import { mountViewer, mountDocumentViewer } from "${module}";
const result = document.createElement("pre"); result.id = "viewer-result";
try { await (${run.toString()})(mountViewer, mountDocumentViewer); result.textContent = "pass"; }
catch (e) { result.textContent = String(e); }
document.body.append(result);
</script>`);
    const { stdout } = await promisify(execFile)(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${join(dir, "profile")}`,
      "--virtual-time-budget=1000", ...chromeArgs, "--dump-dom", pathToFileURL(html).href + "?host=1"], { timeout: 60_000, maxBuffer: 4 << 20 });
    expect(/<pre id="viewer-result">([^]*?)<\/pre>/.exec(stdout)?.[1]).toBe("pass");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test.skipIf(!existsSync(CHROME))("複数の埋め込みは URL・フォーカス・ページリンク・再マウントをそれぞれ分離する", async () => {
  await inBrowser(async (mount, mountDocument) => {
    const check = (ok: boolean, why: string) => { if (!ok) throw new Error(why); };
    const tick = () => new Promise((resolve) => setTimeout(resolve, 120));
    const host = document.createElement("button"), a = document.getElementById("root")!, b = document.createElement("div");
    document.body.append(b, host);
    for (const el of [a, b]) el.style.cssText = "width:320px;height:420px";
    a.tabIndex = -1;
    a.className = "host";
    host.focus();
    history.replaceState({ host: 1 }, "", "#p2");
    const input = { deck: { format: "kumu-scene/1", title: "文書", pageSize: { w: 600, h: 800 }, pages: [{ id: "a", nodes: [] }, { id: "b", nodes: [] }] } as never };
    const renderer: Renderer = {
      ready: async () => ({}), pageCount: (deck) => deck.pages.length,
      renderPage: (_, i) => ({ svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 800" data-page="${i}"><a href="#p2"><text>次へ</text></a></svg>`, notes: "", fonts: [], warnings: [] }),
    };
    const opts = { renderer, syncHash: false, autoFocus: false };
    const first = mount(a, input, opts), second = mount(b, input, opts);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    check(first.page === 0 && second.page === 0 && document.activeElement === host && location.hash === "#p2", "ホストの状態を変えない");
    history.replaceState({ host: 2 }, "", "#route");
    const link = () => a.querySelector("a")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    check(!link() && first.page === 1 && second.page === 0, "同じ表示のページだけを送る");
    first.update({ deck: { format: "kumu-scene/1", pages: [] } as never });
    check(!a.querySelector("[data-page]"), "空の入力に古いページを残さない");
    first.destroy(); second.destroy();
    check(a.tabIndex === -1 && a.className === "host" && !b.hasAttribute("tabindex"), "ホストの属性を戻す");
    const left = mountDocument(a, input, { renderer, hideLogo: true }), right = mountDocument(b, input, { renderer });
    check(a.querySelector(".kumu-docs-name")?.textContent === "文書" && !a.querySelector(".kumu-docs-brand") && a.querySelector(".kumu-docs-mark")!.getBoundingClientRect().width > 0 && !!b.querySelector(".kumu-docs-brand"), "指定した文書だけロゴを隠し、アイコンと名前を残す");
    first.destroy(); first.next();
    await tick();
    const nav = a.querySelector("nav")!, other = b.querySelector("nav")!;
    check(nav.hidden && other.hidden && nav.id !== other.id && a.querySelector("[aria-controls]")?.getAttribute("aria-controls") === nav.id, "狭い枠の目次は別々に閉じている");
    check(!link(), "文書内のリンクを処理する");
    await tick();
    check(a.querySelector("input")?.value === "2" && b.querySelector("input")?.value === "1", "文書内の移動は独立する");
    check(location.hash === "#route" && history.state.host === 2 && document.activeElement === host, "文書の移動もホストに影響しない");
    left.update({ deck: { format: "kumu-scene/1", title: "更新", pageSize: { w: 600, h: 800 }, pages: [] } as never });
    check(!a.querySelector(".kumu-docs-paper") && a.querySelector("strong")?.textContent === "更新", "原稿を差し替える");
    left.destroy(); right.destroy(); left.update(input);
    check(!a.children.length && !b.children.length, "文書を閉じたあと描き直さない");
  });
}, 60_000);

test.skipIf(!existsSync(CHROME))("デッキ更新は同じ SVG でも書体を待ち、古い準備と閉じた後の完了を反映しない", async () => {
  await inBrowser(async (mount) => {
    const root = document.getElementById("root")!, done: (() => void)[] = [];
    let reports = 0;
    const deck = ({ format: "kumu-scene/1", pages: [{}] } as never);
    const viewer = mount(root, { deck }, { renderer: {
      ready: () => new Promise((resolve) => done.push(() => resolve({}))),
      pageCount: () => 1,
      renderPage: () => ({ svg: '<svg xmlns="http://www.w3.org/2000/svg" id="page" viewBox="0 0 960 540"/>', notes: "", fonts: [], warnings: [] }),
    }, onDiagnostics: () => reports++ });
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    const check = (ok: boolean, why: string) => { if (!ok) throw new Error(why); };
    const hidden = () => root.querySelector<SVGSVGElement>("#page")!.style.visibility === "hidden";
    viewer.update({ deck });
    done[0]!(); await tick();
    check(hidden() && reports === 0, "初回の準備は更新後のページを見せない");
    done[1]!(); await tick();
    check(!hidden() && reports === 1, "今のデッキの書体がそろったら見せる");
    const svg = root.querySelector("#page");
    viewer.update({ deck });
    check(hidden() && root.querySelector("#page") === svg, "同じ SVG も更新の書体を待つ");
    viewer.update({ deck });
    done[2]!(); await tick();
    check(hidden() && reports === 1, "前の更新の準備も反映しない");
    done[3]!(); await tick();
    check(!hidden() && reports === 2, "最後の更新だけが表示・診断する");
    viewer.update({ deck });
    viewer.destroy();
    done[4]!(); await tick();
    check(root.childElementCount === 0 && reports === 2, "閉じた後に表示・診断しない");
  });
}, 60_000);

test.skipIf(!existsSync(CHROME))("ドラッグ中に書体がそろったら両ページを同じ位置で描き直す", async () => {
  await inBrowser(async (mount) => {
    document.body.style.height = "540px";
    const root = document.getElementById("root")!;
    const check = (ok: boolean, why: string) => { if (!ok) throw new Error(why); };
    for (const changes of [false, true]) {
      let ready = false, finish!: () => void;
      const viewer = mount(root, { deck: ({ format: "kumu-scene/1", pages: [{}, {}] } as never) }, { start: 0, renderer: {
        ready: () => new Promise((resolve) => { finish = () => { ready = true; resolve({}); }; }),
        pageCount: (d) => d.pages.length,
        renderPage: (_, i) => ({ svg: `<svg xmlns="http://www.w3.org/2000/svg" id="p${i}" viewBox="0 0 960 540" data-font="${changes && ready ? "ready" : "draft"}"><a href="#target"><text x="0" y="20">リンク</text></a></svg>`, notes: ready ? "準備済み" : "準備前", fonts: [], warnings: [] }),
      } });
      const stage = root.firstElementChild!, b = stage.getBoundingClientRect();
      let time = 0;
      const ev = (type: string, x: number) => {
        const e = new PointerEvent(type, { pointerId: 1, pointerType: "touch", clientX: b.left + b.width * x, clientY: b.top + b.height / 2, bubbles: true });
        Object.defineProperty(e, "timeStamp", { value: time += 16 });
        return stage.dispatchEvent(e);
      };
      ev("pointerdown", 0.7); ev("pointermove", 0.5);
      const old = root.querySelector<SVGSVGElement>("#p0")!, preview = root.querySelector<SVGSVGElement>("#p1")!;
      const currentTransform = old.style.transform, previewTransform = preview.style.transform;
      check(preview.style.visibility === "hidden", "準備前は隣も隠す");
      finish(); await new Promise((resolve) => setTimeout(resolve, 0));
      const current = root.querySelector<SVGSVGElement>("#p0")!, beside = root.querySelector<SVGSVGElement>("#p1")!;
      check(current.style.visibility === "" && beside.style.visibility === "", "準備が済んだら両方を見せる");
      check(current.style.transform === currentTransform && beside.style.transform === previewTransform, "描き直しても両方のドラッグ位置を保つ");
      check(beside.dataset.font === (changes ? "ready" : "draft"), "隣も今の書体で描く");
      check(changes ? beside !== preview : beside === preview, "SVG が同じなら隣の要素を保つ");
      const link = beside.querySelector<SVGAElement>("a")!;
      link.focus();
      check(document.activeElement !== link, "描き直しても隣へフォーカスを入れない");
      ev("pointermove", 0.3); ev("pointerup", 0.3);
      check(viewer.page === 1 && root.querySelector("#p1") === beside && root.textContent!.includes("準備済み"), "準備後の隣とノートをそのまま引き継ぐ");
      viewer.destroy();
    }
  });
}, 60_000);

test.skipIf(!existsSync(CHROME))("全画面にできない埋め込みでは項目を出さず F を取らない。断られた要求は捕まえる", async () => {
  await inBrowser(async (mount) => {
    const check = (ok: boolean, message: string) => { if (!ok) throw new Error(message); };
    const renderer = { ready: async () => ({}), pageCount: () => 1,
      renderPage: () => ({ svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540"/>', notes: "", fonts: [], warnings: [] }) };
    let unhandled = 0;
    addEventListener("unhandledrejection", (e) => { unhandled++; e.preventDefault(); });
    const tryCase = (enabled: boolean, request: unknown) => {
      Object.defineProperty(document, "fullscreenEnabled", { configurable: true, get: () => enabled });
      const root = document.createElement("div");
      document.body.append(root);
      Object.defineProperty(root, "requestFullscreen", { configurable: true, value: request });
      const viewer = mount(root, { deck: ({ format: "kumu-scene/1", pages: [{}] } as never) }, { renderer });
      const event = new KeyboardEvent("keydown", { key: "f", bubbles: true, cancelable: true });
      root.dispatchEvent(event);
      const shown = root.querySelector('[role="menu"]')!.textContent!.includes("全画面");
      viewer.destroy(); root.remove();
      return { shown, taken: event.defaultPrevented };
    };
    let a = tryCase(false, () => Promise.resolve());
    check(!a.shown && !a.taken, "文書が全画面を許さないとき");
    a = tryCase(true, undefined);
    check(!a.shown && !a.taken, "要素に requestFullscreen がないとき");
    let asked = 0;
    a = tryCase(true, () => { asked++; return Promise.reject(new TypeError("denied")); });
    check(a.shown && a.taken && asked === 1, "全画面にできるときは項目を出し F で求める");
    await new Promise((resolve) => setTimeout(resolve, 0));
    check(unhandled === 0, "断られた要求を捕まえる");
  });
}, 60_000);

test.skipIf(!existsSync(CHROME))("操作ボタンの Space を奪わず、メニューと色の窓に入り、閉じると戻る", async () => {
  await inBrowser((mount) => {
    const root = document.getElementById("root")!;
    const viewer = mount(root, { deck: ({ format: "kumu-scene/1", pages: [{}, {}] } as never) }, { renderer: {
      ready: async () => ({}), pageCount: (d) => d.pages.length,
      renderPage: () => ({ svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540"/>', notes: "", fonts: [], warnings: [] }),
    } });
    const check = (ok: boolean, message: string) => { if (!ok) throw new Error(message); };
    const key = (target: Element, name: string, shiftKey = false) => {
      const event = new KeyboardEvent("keydown", { key: name, shiftKey, bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      return event;
    };
    const more = root.querySelector<HTMLButtonElement>('[aria-label="そのほかの操作"]')!;
    const menu = root.querySelector<HTMLElement>('[role="menu"]')!;
    more.focus();
    check(!key(more, " ").defaultPrevented && viewer.page === 0, "Space はボタンの標準操作に残す");
    check(menu.parentElement!.style.opacity === "1", "ボタンにフォーカスを残したままキーを押してもパネルを出す");
    more.click();
    check(document.activeElement === menu.querySelector("button"), "開くと最初の項目にフォーカスする");
    check(Boolean(more.compareDocumentPosition(menu) & Node.DOCUMENT_POSITION_FOLLOWING), "Tab の順でトリガーの後にメニューがある");
    const first = menu.querySelector("button")!;
    check(!key(first, " ").defaultPrevented, "メニューの項目でも Space を残す");
    first.click();
    check(document.activeElement === more && menu.style.display === "none", "項目を押すとトリガーに戻る");
    key(more, " "); more.click();
    check(document.activeElement === first && menu.style.display === "block", "もう一度キーで開いても最初の項目に入る");
    key(document.activeElement!, "Escape");
    check(document.activeElement === more && menu.style.display === "none", "Escape でトリガーに戻る");
    root.focus(); key(root, "L", true);
    const pen = root.querySelector<HTMLButtonElement>('[aria-label="ペンの色"]')!;
    pen.focus(); pen.click();
    const red = root.querySelector<HTMLButtonElement>('[aria-label="ペンの色: 赤"]')!;
    const blue = root.querySelector<HTMLButtonElement>('[aria-label="ペンの色: 青"]')!;
    check(document.activeElement === red, "色の窓は選択色から操作できる");
    blue.focus();
    check(!key(blue, " ").defaultPrevented, "色のボタンでも Space を残す");
    blue.click();
    check(document.activeElement === pen && pen.getAttribute("aria-expanded") === "false", "色を選ぶとペンに戻る");
    pen.click();
    check(document.activeElement === blue, "選んだ青で色の窓を開く");
    key(blue, "Escape");
    check(document.activeElement === pen, "色の窓も Escape で戻る");
    pen.click(); key(blue, "L", true);
    check(document.activeElement === root, "ペンを止めても非表示のボタンにフォーカスを残さない");
    key(root, " ");
    check(viewer.page === 1, "ビューアー自身の Space はページを送る");
    const num = root.querySelector("input")!;
    num.focus(); key(num, "1");
    check(menu.parentElement!.style.opacity === "1", "ページ番号のキー操作でもパネルを出す");
    // 非アクティブな文書では、フォーカスが移っても focusout が届かないことがある
    root.addEventListener("focusout", (e) => e.stopPropagation(), { capture: true, once: true });
    key(num, "Escape");
    check(document.activeElement === root && menu.parentElement!.style.opacity === "0", "ページ番号から Escape で戻るとパネルも隠す");
    viewer.destroy();
  });
}, 60_000);

test.skipIf(!existsSync(CHROME))("同じページへの移動は線を残し、ページ移動とデッキ更新は線を消す", async () => {
  await inBrowser((mount) => {
    const root = document.getElementById("root")!;
    const deck = ({ format: "kumu-scene/1", pages: [{}, {}] } as never);
    const viewer = mount(root, { deck }, { renderer: {
      ready: async () => ({}), pageCount: (d) => d.pages.length,
      renderPage: () => ({ svg: '<svg xmlns="http://www.w3.org/2000/svg" id="page" viewBox="0 0 960 540"/>', notes: "", fonts: [], warnings: [] }),
    } });
    const ink = root.querySelector("#page")!.nextElementSibling!, strokes = ink.firstElementChild!;
    const pen = () => root.dispatchEvent(new KeyboardEvent("keydown", { key: "L", shiftKey: true, bubbles: true }));
    const add = () => { pen(); for (const type of ["pointerdown", "pointerup"]) ink.dispatchEvent(new PointerEvent(type, { pointerId: 1, bubbles: true })); pen(); }; // ペンで 1 本書いて止める
    const count = (n: number) => { if (strokes.childElementCount !== n) throw new Error(`線が ${n} 本でない`); };
    add(); viewer.prev(); count(1);
    pen();
    document.documentElement.lang = "en";
    viewer.show(0); count(1);
    if (!root.querySelector('[aria-label="Pen color"]')) throw new Error("ペンの表示が切り替わらない");
    pen();
    root.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })); count(1);
    const num = root.querySelector("input")!;
    num.value = "1";
    num.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); count(1);
    window.dispatchEvent(new HashChangeEvent("hashchange")); count(1);
    viewer.next(); count(0);
    add(); viewer.next(); count(1);
    viewer.show(999); count(1);
    viewer.prev(); count(0);
    add(); viewer.update({ deck }); count(0);
    viewer.destroy();
  });
}, 60_000);

test.skipIf(!existsSync(CHROME))("縦長の画面で隠れたパネルはタッチを遮らず、マウス・表示中・レーザーの操作は残す", async () => {
  await inBrowser((mount) => {
    document.body.style.cssText = "margin:0;width:390px;height:800px";
    const root = document.getElementById("root")!;
    const viewer = mount(root, { deck: ({ format: "kumu-scene/1", pages: [{}, {}] } as never) }, { start: 1, renderer: {
      ready: async () => ({}), pageCount: (d) => d.pages.length,
      renderPage: () => ({ svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540"/>', notes: "", fonts: [], warnings: [] }),
    } });
    const check = (ok: boolean, why: string) => { if (!ok) throw new Error(why); };
    const more = root.querySelector<HTMLButtonElement>("[aria-haspopup=menu]")!, panel = more.parentElement!.parentElement!;
    const hit = (x: number, y: number) => document.elementFromPoint(x, y)!;
    const tap = (x: number, y: number) => {
      const target = hit(x, y);
      for (const type of ["pointerdown", "pointerup"]) target.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: "touch", clientX: x, clientY: y, bubbles: true }));
      target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    };
    check(panel.style.opacity === "0" && !panel.contains(hit(43, 780)), "隠れたパネルの場所でもページがタッチを受ける");
    tap(43, 780);
    check(viewer.page === 0 && panel.style.opacity === "0", "左下の隠れたパネルを貫いて前のページへ送る");
    tap(195, 400);
    check(panel.style.opacity === "1", "中央のタッチで出す");
    const next = root.querySelector<HTMLButtonElement>('[aria-label="次のページ（→）"]')!.getBoundingClientRect();
    tap(next.x + next.width / 2, next.y + next.height / 2);
    check(viewer.page === 1, "見えるパネルの次へボタンは押せる");
    tap(195, 400);
    hit(43, 780).dispatchEvent(new PointerEvent("pointermove", { pointerType: "mouse", clientX: 43, clientY: 780, bubbles: true }));
    check(panel.style.opacity === "1" && panel.contains(hit(43, 780)), "マウスを隠れたパネルの場所に動かすと出して押せる");
    panel.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }));
    root.dispatchEvent(new KeyboardEvent("keydown", { key: "l", bubbles: true }));
    tap(43, 780);
    check(panel.style.opacity === "1" && viewer.page === 1, "レーザー中は隠れたパネルをタッチで出せる");
    const b = more.getBoundingClientRect();
    tap(b.x + b.width / 2, b.y + b.height / 2);
    const laser = root.querySelector<HTMLButtonElement>('[role="menuitem"]:nth-child(2)')!, r = laser.getBoundingClientRect();
    tap(r.x + r.width / 2, r.y + r.height / 2);
    check(laser.textContent!.includes("レーザーポインター") && !laser.textContent!.includes("止める"), "メニューからレーザーを止められる");
    viewer.destroy();
  }, ["--window-size=390,1000"]);
}, 60_000);

test.skipIf(!existsSync(CHROME))("タッチの払いと左右 30% の叩き・クリックでページを送り、マウスで引く・中央・パネル・ペンの間は送らない（中央の叩きはパネルを出し入れする）", async () => {
  await inBrowser(async (mount) => {
    const root = document.getElementById("root")!;
    document.body.style.height = "540px"; // mount は root の高さを 100% にするので、親の高さがないとページが 0 × 0 になる
    const viewer = mount(root, { deck: ({ format: "kumu-scene/1", pages: [{}, {}, {}] } as never) }, { renderer: {
      ready: async () => ({}), pageCount: (d) => d.pages.length,
      renderPage: () => ({ svg: '<svg xmlns="http://www.w3.org/2000/svg" id="page" viewBox="0 0 960 540"/>', notes: "", fonts: [], warnings: [] }),
    } });
    const frame = root.querySelector("#page")!.parentElement!, b = frame.parentElement!.getBoundingClientRect();
    const check = (ok: boolean, message: string) => { if (!ok) throw new Error(message); };
    const at = (r: number) => b.left + b.width * r, y = b.top + b.height / 2;
    let time = 0;
    const touch = (x0: number, x1: number, pointerType = "touch", target: Element = frame) => {
      for (const [type, x] of [["pointerdown", x0], ["pointerup", x1]] as const) {
        const e = new PointerEvent(type, { pointerId: 1, pointerType, clientX: x, clientY: y, bubbles: true });
        Object.defineProperty(e, "timeStamp", { value: time += 16 });
        target.dispatchEvent(e);
      }
    };
    touch(at(0.9), at(0.9)); check(viewer.page === 1, "右 30% を叩くと次へ");
    touch(at(0.1), at(0.1)); check(viewer.page === 0, "左 30% を叩くと前へ");
    touch(at(0.5), at(0.5)); check(viewer.page === 0, "中央を叩いても送らない");
    const panel = root.querySelector("[aria-haspopup=menu]")!.parentElement!.parentElement!;
    check(panel.parentElement === root.firstElementChild && panel.style.opacity === "1", "パネルはページでなく表示領域に置き、タッチで中央を叩くと出す");
    touch(at(0.5), at(0.5)); check(panel.style.opacity === "0", "もう一度中央を叩くと隠す");
    touch(at(0.5), at(0.5), "mouse"); check(panel.style.opacity === "0", "マウスで中央を押してもパネルは出さない");
    touch(at(0.9), at(0.9), "mouse"); check(viewer.page === 1, "マウスで右 30% を押すと次へ");
    touch(at(0.6), at(0.3), "mouse"); check(viewer.page === 1, "マウスで引いても送らない");
    touch(at(0.1), at(0.1), "mouse"); check(viewer.page === 0, "マウスで左 30% を押すと前へ");
    touch(at(0.9), at(0.9), "touch", frame.parentElement!); check(viewer.page === 1, "ページの外の余白を叩いても送る");
    viewer.show(0);
    touch(at(0.6), at(0.3)); check(viewer.page === 1, "左へ払うと次へ");
    touch(at(0.3), at(0.6)); check(viewer.page === 0, "右へ払うと前へ");
    const pointer = (target: Element | Document, type: string, id: number, pointerType = "touch") => target.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType, clientX: at(0.9), clientY: y, bubbles: true }));
    pointer(frame, "pointerdown", 1, "mouse"); pointer(document, "pointerup", 1, "mouse");
    touch(at(0.9), at(0.9), "mouse"); check(viewer.page === 1, "外でマウスを離した後も次のクリックで送る");
    viewer.show(0);
    pointer(frame, "pointerdown", 1); pointer(frame, "pointerdown", 2); pointer(frame, "pointerdown", 3);
    pointer(frame, "pointerup", 3); check(viewer.page === 0, "3 本目の指でも送らない");
    pointer(frame, "pointerup", 2); pointer(frame, "pointerdown", 4); pointer(frame, "pointerup", 4);
    check(viewer.page === 0, "最初の指が残る間は、新しい指でも送らない");
    pointer(frame, "pointerup", 1);
    touch(at(0.9), at(0.9)); check(viewer.page === 1, "全部離した後はタップで送る");
    viewer.show(0);
    pointer(frame, "pointerdown", 1); pointer(frame, "pointercancel", 1); pointer(frame, "pointerup", 1);
    check(viewer.page === 0, "取り消した操作では送らない");
    touch(at(0.9), at(0.9)); check(viewer.page === 1, "取り消した後はタップで送る");
    viewer.show(0);
    root.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true }));
    const notes = root.querySelector("aside")!;
    pointer(notes, "pointerdown", 1); pointer(frame, "pointerdown", 2); pointer(frame, "pointerup", 2);
    check(viewer.page === 0, "ノート上の指が残る間も送らない");
    pointer(notes, "pointerup", 1);
    pointer(frame, "pointerdown", 1); pointer(notes, "pointerdown", 2); pointer(frame, "pointerup", 1);
    check(viewer.page === 0, "ページを押した後にノートへ指を置いても送らない");
    pointer(notes, "pointerup", 2);
    touch(at(0.9), at(0.9)); check(viewer.page === 1, "ノート上も全部離した後は送る");
    viewer.show(0);
    const svg = root.querySelector("#page")!, ns = "http://www.w3.org/2000/svg";
    const link = document.createElementNS(ns, "a"), label = document.createElementNS(ns, "text");
    link.setAttribute("href", "https://example.com/"); link.append(label); svg.append(link);
    let clicks = 0;
    link.addEventListener("click", (e) => { e.preventDefault(); clicks++; });
    for (const pointerType of ["mouse", "touch"]) {
      touch(at(0.9), at(0.9), pointerType, label);
      label.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      check(viewer.page === 0 && link.isConnected, "リンクの子を押してもページを替えない");
    }
    check(clicks === 2, "リンクのクリックを残す");
    const text = document.createElementNS(ns, "text"); text.textContent = "選択する文字"; svg.append(text);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const selection = document.getSelection()!;
    viewer.show(1);
    for (const r of [0.1, 0.9]) {
      text.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 1, pointerType: "mouse", clientX: at(r), clientY: y, bubbles: true }));
      text.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, pointerType: "mouse", clientX: at(r) + 8, clientY: y, bubbles: true }));
      // 合成イベントは字を選ばないので、短いドラッグでブラウザーが作る選択をここで置く
      const range = document.createRange(); range.setStart(text.firstChild!, 0); range.setEnd(text.firstChild!, 1);
      selection.removeAllRanges(); selection.addRange(range);
      text.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, pointerType: "mouse", clientX: at(r) + 8, clientY: y, bubbles: true }));
      check(viewer.page === 1 && selection.toString() === "選" && text.isConnected, "8px のドラッグで選んだ字とページを左右とも残す");
      selection.removeAllRanges();
    }
    touch(at(0.9), at(0.9), "mouse"); check(viewer.page === 2, "選択を消した後のクリックは送る");
    viewer.show(0);
    touch(at(0.9), at(0.9), "touch", root.querySelector('[aria-label="そのほかの操作"]')!); check(viewer.page === 0, "パネルの上では送らない");
    root.dispatchEvent(new KeyboardEvent("keydown", { key: "L", shiftKey: true, bubbles: true }));
    touch(at(0.6), at(0.3)); check(viewer.page === 0, "ペンの間は送らない");
    viewer.destroy();
  });
}, 60_000);

test.skipIf(!existsSync(CHROME))("払いの確定は半幅と離す直前の速度で決め、停止・引き返しをタップにしない", async () => {
  await inBrowser(async (mount) => {
    const root = document.getElementById("root")!;
    const check = (ok: boolean, why: string) => { if (!ok) throw new Error(why); };
    for (const width of [320, 800]) {
      document.body.style.height = "540px";
      root.style.maxWidth = `${width}px`;
      const viewer = mount(root, { deck: ({ format: "kumu-scene/1", pages: [{}, {}, {}] } as never) }, { start: 1, renderer: {
        ready: async () => ({}), pageCount: (d) => d.pages.length,
        renderPage: (_, i) => ({ svg: `<svg xmlns="http://www.w3.org/2000/svg" id="p${i}" viewBox="0 0 960 540"/>`, notes: "", fonts: [], warnings: [] }),
      } });
      await Promise.resolve();
      const stage = root.firstElementChild!;
      let clock = 0;
      const gesture = (points: [number, number, number?][], expected: number, why: string, cancel = false) => {
        viewer.show(1);
        const b = root.querySelector("#p1")!.getBoundingClientRect();
        for (let i = 0; i < points.length; i++) {
          const [x, t, y = 0.5] = points[i]!;
          const type = i === 0 ? "pointerdown" : i === points.length - 1 ? (cancel ? "pointercancel" : "pointerup") : "pointermove";
          const e = new PointerEvent(type, { pointerId: 1, pointerType: "touch", clientX: b.left + b.width * x, clientY: b.top + b.height * y, bubbles: true });
          Object.defineProperty(e, "timeStamp", { value: clock + t });
          stage.dispatchEvent(e);
          if (i !== points.length - 1) check(viewer.page === 1, "指を離すまでは確定しない");
        }
        clock += 3000;
        check(viewer.page === expected, `${width}px: ${why}`);
      };
      gesture([[0.8, 0], [0.6, 200], [0.6, 500]], 1, "短く引いて止めたら戻す");
      gesture([[0.8, 0], [0.35, 600], [0.35, 900]], 1, "半幅に届かず止めたら戻す");
      gesture([[0.8, 0], [0.25, 600], [0.25, 900]], 2, "半幅を超えて止めたら次へ");
      gesture([[0.2, 0], [0.75, 600], [0.75, 900]], 0, "逆向きも半幅で前へ");
      gesture([[0.8, 0], [0.6, 40], [0.55, 60]], 2, "勢いをつけて離せば半幅未満でも次へ");
      gesture([[0.2, 0], [0.4, 40], [0.45, 60]], 0, "逆向きのフリックで前へ");
      for (const released of [99, 100, 101, 120]) {
        gesture([[0.8, 0], [0.55, 90], [0.55, released]], 2, `${released}ms: 疎な動きも時間窓に重なる区間から速度を求める`);
        gesture([[0.2, 0], [0.45, 90], [0.45, released]], 0, `${released}ms: 逆向きも同じ時間窓で判定する`);
      }
      gesture([[0.8, 0], [0.55, 90], [0.55, 190]], 1, "時間窓全体で停止していれば勢いを残さない");
      gesture([[0.8, 0], [0.75, 18], [0.7, 36], [0.65, 54], [0.6, 72], [0.55, 90], [0.55, 101]], 2, "細かいイベントでも同じフリックになる");
      gesture([[0.8, 0], [0.6, 0], [0.55, 0]], 1, "時間差のないイベントで無限の速度を作らない");
      gesture([[0.8, 0], [0.76, 5], [0.75, 10]], 1, "ごく短い移動は速くても送らない");
      gesture([[0.8, 0], [0.7, 20], [0.6, 40], [0.6, 400]], 1, "最初の勢いを停止後に残さない");
      gesture([[0.8, 0], [0.3, 40], [0.3, 50], [0.4, 65], [0.45, 80]], 1, "引き返したら最初の向きに送らない");
      gesture([[0.9, 0], [0.5, 100], [0.9, 300], [0.9, 500]], 1, "端へ引き戻して離してもタップにしない");
      gesture([[0.8, 0], [0.2, 100], [0.2, 120]], 1, "キャンセルは長く引いても送らない", true);
      gesture([[0.8, 0, 0.1], [0.6, 40, 0.8], [0.55, 60, 1]], 1, "縦方向が主な操作では送らない");
      viewer.destroy();
    }
  });
}, 60_000);

test.skipIf(!existsSync(CHROME))("払うと前のページを押し出して次のページを滑り込ませ、終われば前のページを外す。キーでは滑らせない", async () => {
  await inBrowser(async (mount) => {
    const root = document.getElementById("root")!;
    document.body.style.height = "540px";
    const viewer = mount(root, { deck: ({ format: "kumu-scene/1", pages: [{}, {}, {}] } as never) }, { renderer: {
      ready: async () => ({}), pageCount: (d) => d.pages.length,
      renderPage: (_, i) => ({ svg: `<svg xmlns="http://www.w3.org/2000/svg" id="p${i}" viewBox="0 0 960 540"><a id="link${i}" href="#target"><text x="0" y="20">リンク</text></a></svg>`, notes: "", fonts: [], warnings: [] }),
    } });
    await Promise.resolve();
    const check = (ok: boolean, message: string) => { if (!ok) throw new Error(message); };
    const frame = root.querySelector("#p0")!.parentElement!, b = frame.getBoundingClientRect(), y = b.top + b.height / 2;
    const p0 = root.querySelector<SVGSVGElement>("#p0")!;
    const ink = p0.nextElementSibling as SVGSVGElement, strokes = ink.firstElementChild!;
    const pen = () => root.dispatchEvent(new KeyboardEvent("keydown", { key: "L", shiftKey: true, bubbles: true }));
    pen(); for (const type of ["pointerdown", "pointerup"]) ink.dispatchEvent(new PointerEvent(type, { pointerId: 1, bubbles: true })); pen(); // ペンで 1 本書いて止める
    const controls = root.querySelector("[aria-haspopup=menu]")!.parentElement!.parentElement as HTMLElement, controlsX = controls.getBoundingClientRect().left;
    const near = (t: string | null | undefined, px: number) => !!t?.startsWith("translateX(") && Math.abs(parseFloat(t.slice(11)) - px) < 0.5;
    let time = 0;
    const ev = (type: string, r: number, pointerType = "touch") => {
      const e = new PointerEvent(type, { pointerId: 1, pointerType, clientX: b.left + b.width * r, clientY: y, bubbles: true });
      Object.defineProperty(e, "timeStamp", { value: time += 16 });
      return frame.dispatchEvent(e);
    };
    ev("pointerdown", 0.3); ev("pointermove", 0.3);
    check(!root.querySelector("#p-1") && !root.querySelector("#p1"), "横に動かなければ隣を描かない");
    ev("pointermove", 0.6);
    check(near(p0.style.transform, (b.width * 0.3) / 3), "最初のページで右へ引くと重く動く");
    check(ink.style.transform === p0.style.transform && ink.parentElement === frame && getComputedStyle(frame).overflow === "hidden", "線も同じ距離を動かし、ページの枠で切る");
    check(controls.style.transform === "" && controls.getBoundingClientRect().left === controlsX, "操作パネルは動かさない");
    ev("pointerup", 0.6);
    check(viewer.page === 0 && p0.style.transform === "" && p0.getAnimations().length === 1, "送れないときは元の位置へ戻す");
    check(ink.style.transform === "" && ink.getAnimations().length === 1 && strokes.childElementCount === 1, "戻す間も線を残す");
    const pageBack = p0.getAnimations()[0]!, inkBack = ink.getAnimations()[0]!;
    check(JSON.stringify((pageBack.effect as KeyframeEffect).getKeyframes()) === JSON.stringify((inkBack.effect as KeyframeEffect).getKeyframes()) && pageBack.startTime === inkBack.startTime, "ページと線を同じ位置から同時に戻す");
    pageBack.finish(); inkBack.finish();
    check(!root.querySelector("#p1"), "先のないほうへ引いても隣のページは出さない");
    ev("pointerdown", 0.6); ev("pointermove", 0.5);
    const peek = root.querySelector<SVGSVGElement>("#p1");
    const m = /^translateX\(calc\(100% - ([\d.]+)px\)\)$/.exec(peek?.style.transform ?? "");
    check(!!m && Math.abs(Number(m[1]) - b.width * 0.1) < 0.5, `引く間は次のページを右隣に並べて動かす: ${peek?.style.transform}`);
    const hiddenLink = peek!.querySelector<SVGAElement>("a")!;
    hiddenLink.focus();
    check(document.activeElement !== hiddenLink, "隣のページにはフォーカスを入れない");
    ev("pointermove", 0.6);
    check(!peek!.isConnected && !root.querySelector("#p-1"), "開始位置まで戻れば隣を外し、範囲外を描かない");
    ev("pointermove", 0.5);
    const cancelled = root.querySelector<SVGSVGElement>("#p1")!;
    ev("pointercancel", 0.5);
    check(cancelled.getAnimations().length === 1, "戻すときは隣のページも外へ戻す");
    cancelled.getAnimations()[0]!.finish();
    await Promise.resolve();
    check(!cancelled.isConnected, "戻し終えたら隣のページを外す");
    check(p0.style.transform === "" && ink.style.transform === "" && ink.getAnimations().length === 1 && strokes.childElementCount === 1, "キャンセルも線を残して一緒に戻す");
    ev("pointerdown", 0.6, "mouse"); ev("pointermove", 0.3, "mouse");
    check(p0.style.transform === "", "マウスで引いてもページを動かさない");
    ev("pointerup", 0.3, "mouse");
    ev("pointerdown", 0.6); ev("pointermove", 0.3);
    check(near(p0.style.transform, -b.width * 0.3), "払う間はページが指について動く");
    const beside = root.querySelector("#p1");
    ev("pointerup", 0.3);
    check(root.querySelectorAll("#p1").length === 1 && root.querySelector("#p1") === beside, "送るときは隣に見せていたページを描き直さず、そのまま入れる");
    const activeLink = beside!.querySelector<SVGAElement>("a")!;
    activeLink.focus();
    check(document.activeElement === activeLink, "送ったページのリンクにはフォーカスできる");
    root.focus();
    const old = root.querySelector("#p0"), next = root.querySelector("#p1");
    check(viewer.page === 1 && !!old && !!next && old.getAnimations().length === 1 && next.getAnimations().length === 1, "払うと前と次のページを滑らせる");
    check(strokes.childElementCount === 0 && ink.style.transform === "" && ink.getAnimations().length === 0, "ページが替われば線を消し、戻す動きも残さない");
    const from = (old!.getAnimations()[0]!.effect as KeyframeEffect).getKeyframes()[0]!.transform;
    check(near(from as string, -b.width * 0.3) && (old as SVGSVGElement).style.transform === "", "指で動かした位置から続けて滑らせる");
    const [slid] = old!.getAnimations();
    slid!.finish(); // 頭なしの Chrome では描くたびに時間が進まないので、終わりまで飛ばす
    await slid!.finished;
    check(!root.querySelector("#p0") && !!root.querySelector("#p1"), "滑り終えたら前のページを外す");
    root.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    check(viewer.page === 2 && !root.querySelector("#p1") && root.querySelector("#p2")!.getAnimations().length === 0, "キーでは瞬時に替える");
    viewer.show(0);
    ev("pointerdown", 0.6); ev("pointermove", 0.4);
    const interrupted = root.querySelector("#p1")!;
    viewer.show(2);
    check(!interrupted.isConnected && !root.querySelector("#p1"), "直接のページ送りでドラッグ中の隣を外す");
    ev("pointermove", 0.3); ev("pointerup", 0.3);
    check(viewer.page === 2 && root.querySelector<SVGSVGElement>("#p2")!.style.transform === "", "ページ送り後に古い指の操作を続けない");
    viewer.show(0);
    ev("pointerdown", 0.6); ev("pointermove", 0.4);
    root.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    check(viewer.page === 2 && !root.querySelector("#p1"), "キーで送っても隣を残さない");
    ev("pointerup", 0.4);
    viewer.update({ deck: ({ format: "kumu-scene/1", pages: [] } as never) });
    ev("pointerdown", 0.6); ev("pointermove", 0.4);
    check(!root.querySelector("#p3"), "空のデッキへ更新した後も範囲外を描かない");
    ev("pointerup", 0.4);
    viewer.destroy();
  });
}, 60_000);

test.skipIf(!existsSync(CHROME))("点検パネルは抑制した指摘の件数と理由を表示し、update でも更新する", async () => {
  await inBrowser(async (mount) => {
    const root = document.getElementById("root")!;
    const check = (ok: boolean, why: string) => { if (!ok) throw new Error(why); };
    const deck = ({ format: "kumu-scene/1", pages: [{}, {}] } as never);
    const viewer = mount(root, {
      deck,
      diagnostics: [{ rule: "layout/body-lines", layer: "layout", severity: "warn", page: 1, message: "本文が 9 行" }],
      suppressed: [
        { rule: "structure/no-divider", layer: "json", severity: "warn", page: 0, message: "扉がない", reason: "スポットライト目次で代替", scope: "deck" },
        { rule: "text/desu-masu", layer: "json", severity: "warn", page: 2, message: "敬体", reason: "引用のため", scope: "page" },
      ],
    }, {
      renderer: {
        ready: async () => ({}),
        pageCount: (d) => d.pages.length,
        renderPage: (_, i) => ({ svg: `<svg xmlns="http://www.w3.org/2000/svg" id="p${i}" viewBox="0 0 960 540"/>`, notes: "", fonts: [], warnings: [] }),
      },
    });
    await Promise.resolve();
    const checks = root.querySelectorAll("aside")[1]!;
    const items = Array.from(root.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    const checkItem = items.find((b) => b.textContent?.includes("点検"))!;
    check(checkItem.textContent!.includes("点検 1（抑制 1）"), `p1 のラベル: ${checkItem.textContent}`);
    check(checks.textContent!.includes("-- 抑制 1 件 --") && checks.textContent!.includes("スポットライト目次で代替"), `p1 の内容: ${checks.textContent}`);
    viewer.show(1);
    await Promise.resolve();
    check(checkItem.textContent!.includes("点検 0（抑制 2）"), `p2 のラベル: ${checkItem.textContent}`);
    check(checks.textContent!.includes("引用のため") && checks.textContent!.includes("スポットライト目次で代替"), `p2 の内容: ${checks.textContent}`);
    viewer.update({ deck, diagnostics: [], suppressed: [] });
    await Promise.resolve();
    check(checkItem.textContent!.includes("点検 0") && !checkItem.textContent!.includes("抑制"), `更新後のラベル: ${checkItem.textContent}`);
    check(checks.textContent === "（指摘なし）", `更新後の内容: ${checks.textContent}`);
    viewer.destroy();
  });
}, 60_000);

test.skipIf(!existsSync(CHROME))("連続するページ送り・更新・破棄は前のアニメーションを残さない", async () => {
  await inBrowser(async (mount) => {
    document.body.style.height = "540px";
    const root = document.getElementById("root")!;
    const deck = ({ format: "kumu-scene/1", pages: [{}, {}, {}] } as never);
    const viewer = mount(root, { deck }, { renderer: {
      ready: async () => ({}), pageCount: (d) => d.pages.length,
      renderPage: (_, i) => ({ svg: `<svg xmlns="http://www.w3.org/2000/svg" id="p${i}" viewBox="0 0 960 540"/>`, notes: "", fonts: [], warnings: [] }),
    } });
    const check = (ok: boolean, message: string) => { if (!ok) throw new Error(message); };
    const swipe = (forward = true) => {
      const stage = root.firstElementChild!, b = stage.getBoundingClientRect(), y = b.top + b.height / 2;
      stage.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 1, pointerType: "touch", clientX: b.left + b.width * (forward ? 0.8 : 0.2), clientY: y, bubbles: true }));
      stage.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, pointerType: "touch", clientX: b.left + b.width * (forward ? 0.2 : 0.8), clientY: y, bubbles: true }));
    };
    swipe();
    root.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    check(!root.querySelector("#p0") && !root.querySelector("#p1") && !!root.querySelector("#p2"), "キーで古いページを直ちに外す");
    swipe(false);
    swipe(false);
    check(!root.querySelector("#p2") && !!root.querySelector("#p0"), "連続した払いで二つ前のページを残さない");
    viewer.update({ deck });
    check(!root.querySelector("#p1") && root.getAnimations({ subtree: true }).length === 0, "更新で退出中のページと入場の動きを片付ける");
    swipe();
    const old = root.querySelector("#p0")!, next = root.querySelector("#p1")!;
    viewer.destroy();
    check(!root.firstChild && !old.getAnimations().length && !next.getAnimations().length, "破棄で両方の動きを取り消す");
  });
}, 60_000);

test.skipIf(!existsSync(CHROME))("短い埋め込みでもメニューと色の窓を切らず、退出中のリンクへフォーカスしない", async () => {
  await inBrowser(async (mount) => {
    document.body.style.height = "160px";
    document.body.style.paddingTop = "300px";
    const root = document.getElementById("root")!;
    root.style.width = "500px";
    const viewer = mount(root, { deck: ({ format: "kumu-scene/1", pages: [{}, {}] } as never) }, { renderer: {
      ready: async () => ({}), pageCount: (d) => d.pages.length,
      renderPage: (_, i) => ({ svg: `<svg xmlns="http://www.w3.org/2000/svg" id="p${i}" viewBox="0 0 960 540"><a href="#target" id="link${i}"><text x="10" y="30">リンク</text></a></svg>`, notes: "", fonts: [], warnings: [] }),
    } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const check = (ok: boolean, message: string) => { if (!ok) throw new Error(message); };
    const stage = root.firstElementChild!, b = stage.getBoundingClientRect();
    const hit = (target: Element) => {
      const r = target.getBoundingClientRect();
      const found = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      check(!!found && target.contains(found), "枠外の操作もポインターで押せる");
      (found as HTMLElement).click();
    };
    const more = root.querySelector<HTMLButtonElement>('[aria-label="そのほかの操作"]')!;
    more.focus();
    more.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    more.click();
    const first = root.querySelector('[role="menu"] button')!;
    check(first.getBoundingClientRect().bottom < b.top, "メニューの項目が stage の外にある");
    hit(first);
    check(root.querySelector<HTMLElement>("aside")!.style.display === "block", "枠外のノート項目が動く");
    root.dispatchEvent(new KeyboardEvent("keydown", { key: "N", bubbles: true }));
    root.dispatchEvent(new KeyboardEvent("keydown", { key: "L", shiftKey: true, bubbles: true }));
    root.querySelector<HTMLButtonElement>('[aria-label="ペンの色"]')!.click();
    hit(root.querySelector('[aria-label="ペンの色: 青"]')!);
    root.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    const area = stage.getBoundingClientRect(), y = area.top + area.height / 2;
    stage.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 1, pointerType: "touch", clientX: area.left + area.width * 0.7, clientY: y, bubbles: true }));
    stage.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, pointerType: "touch", clientX: area.left + area.width * 0.3, clientY: y, bubbles: true }));
    const current = root.querySelector<SVGAElement>("#link1")!, previous = root.querySelector<SVGAElement>("#link0")!;
    check(!!current && !!previous, "退出中と入場中のページを用意する");
    current.focus();
    check(document.activeElement === current, "現在のリンクへフォーカスできる");
    previous.focus();
    check(document.activeElement === current, "退出中のリンクへフォーカスを移さない");
    const clip = current.closest("svg")!.parentElement!;
    check(getComputedStyle(clip).overflow === "hidden" && !clip.contains(more), "スライドだけを切り抜く");
    viewer.destroy();
  });
}, 60_000);

test.skipIf(!existsSync(CHROME))("onPage は開いたときと、見せるページか全ページ数が変わったときだけ知らせる", async () => {
  await inBrowser(async (mount) => {
    document.body.style.height = "540px";
    location.hash = "";
    const root = document.getElementById("root")!, seen: string[] = [];
    const deck = (n: number) => ({ format: "kumu-scene/1", pages: Array.from({ length: n }, () => ({})) } as never);
    const viewer = mount(root, { deck: deck(4) }, { start: 1, onPage: (i, n) => seen.push(`${i}/${n}`), renderer: {
      ready: async () => ({}), pageCount: (d) => d.pages.length,
      renderPage: () => ({ svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540"/>', notes: "", fonts: [], warnings: [] }),
    } });
    const check = (want: string[], why: string) => { if (seen.join(" ") !== want.join(" ")) throw new Error(`${why}: ${seen.join(" ")}`); seen.length = 0; };
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    await tick();
    check(["1/4"], "開いたときの start");
    root.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    check(["2/4"], "キー");
    const stage = root.firstElementChild!, b = stage.getBoundingClientRect();
    for (const type of ["pointerdown", "pointerup"]) stage.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: "mouse", clientX: b.left + b.width * 0.9, clientY: b.top + b.height / 2, bubbles: true }));
    check(["3/4"], "右端のクリック");
    viewer.show(0);
    check(["0/4"], "show");
    viewer.show(0); viewer.prev(); document.fonts.dispatchEvent(new Event("loadingdone")); await tick();
    check([], "動かない操作と書体の描き直し");
    location.hash = "#p3"; await tick();
    check(["2/4"], "#p3");
    viewer.update({ deck: deck(5) });
    check(["2/5"], "全ページ数だけ変わる更新");
    viewer.update({ deck: deck(2) });
    check(["1/2"], "減って番号を詰める更新");
    viewer.update({ deck: deck(2) });
    check([], "同じ数の更新");
    viewer.update({ deck: deck(0) });
    check(["1/0"], "空のデッキ");
    viewer.destroy();
  });
}, 60_000);

test.skipIf(!existsSync(CHROME))("onPage 内の操作は、クリック・払いのアニメーションを取り消せる", async () => {
  await inBrowser((mount) => {
    document.body.style.height = "540px";
    const root = document.getElementById("root")!;
    for (const gesture of ["click", "swipe"]) for (const action of ["show", "update", "destroy"]) {
      location.hash = "";
      const animations: Animation[] = [], animate = Element.prototype.animate;
      Element.prototype.animate = function (...args: Parameters<typeof animate>) { const a = animate.apply(this, args); animations.push(a); return a; };
      try {
        const deck = ({ format: "kumu-scene/1", pages: [{}, {}, {}] } as never);
        const viewer = mount(root, { deck }, { start: 0, renderer: {
          ready: async () => ({}), pageCount: (d) => d.pages.length,
          renderPage: (_d, i) => ({ svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540" id="p${i}"/>`, notes: "", fonts: [], warnings: [] }),
        }, onPage: (i) => { if (i === 1) { if (action === "show") viewer.show(2); else if (action === "update") viewer.update({ deck: ({ format: "kumu-scene/1", pages: [{}] } as never) }); else viewer.destroy(); } } });
        const stage = root.firstElementChild!, b = stage.getBoundingClientRect();
        const points = gesture === "click" ? [0.9, 0.9] : [0.9, 0.1, 0.1];
        points.forEach((x, i) => stage.dispatchEvent(new PointerEvent(i === 0 ? "pointerdown" : i === points.length - 1 ? "pointerup" : "pointermove", {
          pointerId: 1, pointerType: gesture === "click" ? "mouse" : "touch", clientX: b.left + b.width * x, clientY: b.top + b.height / 2, bubbles: true,
        })));
        if (animations.length !== 2 || animations.some((a) => a.playState !== "idle")) throw new Error(`${gesture}/${action}: 古い動きが残った`);
        if (action === "destroy" ? root.childElementCount !== 0 : viewer.page !== (action === "show" ? 2 : 0)) throw new Error(`${gesture}/${action}: ホストの操作が反映されない`);
        viewer.destroy();
      } finally { Element.prototype.animate = animate; }
    }
  });
}, 60_000);

test.skipIf(!existsSync(CHROME))("update で同じ参照の画像の中身が替わると描き直し、ほかの更新では作った描く部品を使い続ける", async () => {
  await inBrowser(async (mount) => {
    const root = document.getElementById("root")!;
    const check = (ok: boolean, why: string) => { if (!ok) throw new Error(why); };
    const deck = ({ format: "kumu-scene/1", title: "", pageSize: { w: 960, h: 540 }, themeName: "t", font: "Noto Sans JP", mono: "Cascadia Mono", cornerRadius: 7.2, copyright: "", composer: "default", textLayout: "estimated", diagnostics: [],
      pages: [{ id: "p1", pageLayout: "page", footer: false, notes: "", nodes: [{ kind: "image", id: "i", rect: { x: 0, y: 0, w: 100, h: 100 }, ref: "logo.png" }] }] } as never);
    const a = "data:image/png;base64,QUFB", b = "data:image/png;base64,QkJC";
    const href = () => root.querySelector("image")?.getAttribute("href");
    const viewer = mount(root, { deck, images: { "logo.png": a }, webFonts: false });
    await new Promise((r) => setTimeout(r, 50));
    check(href() === a, `最初の画像: ${href()}`);
    viewer.update({ deck, images: { "logo.png": b }, webFonts: false });
    await new Promise((r) => setTimeout(r, 50));
    check(href() === b, `中身の替わった画像を描かない: ${href()}`);
    viewer.destroy();
  });
}, 60_000);

test.skipIf(!existsSync(CHROME))("操作部品にフォーカスしたまま破棄しても同じ root に再マウントできる", async () => {
  await inBrowser(async (mount) => {
    const root = document.getElementById("root")!, deck = ({ format: "kumu-scene/1", pages: [{}, {}] } as never);
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    const key = (value: string, shiftKey = false) => root.dispatchEvent(new KeyboardEvent("keydown", { key: value, shiftKey, bubbles: true }));
    const check = (ok: boolean, why: string) => { if (!ok) throw new Error(why); };
    for (const target of ["button", "input", "menu", "palette"]) {
      let ready!: () => void;
      const viewer = mount(root, { deck }, { start: 0, renderer: {
        ready: () => new Promise((resolve) => { ready = () => resolve({}); }), pageCount: () => 2,
        renderPage: (_d, i) => ({ svg: `<svg xmlns="http://www.w3.org/2000/svg" id="page${i}" viewBox="0 0 960 540"/>`, notes: "", fonts: [], warnings: [] }),
      } });
      if (target === "menu") { const more = root.querySelector<HTMLButtonElement>("[aria-haspopup=menu]")!; more.focus(); more.click(); }
      else if (target === "palette") { key("L", true); root.querySelector<HTMLButtonElement>(".kumu-viewer-pen")!.click(); }
      const selector = target === "menu" ? '[role="menu"] button' : target === "palette" ? '[aria-pressed="true"]' : target;
      const control = root.querySelector<HTMLElement>(selector)!;
      control.focus();
      check(document.activeElement === control, `${target}: 破棄前にフォーカスする`);
      viewer.destroy();
      check(root.childElementCount === 0, `${target}: 破棄で空にする`);
      const next = mount(root, { deck }, { start: 0, renderer: {
        ready: async () => ({}), pageCount: () => 2,
        renderPage: (_d, i) => ({ svg: `<svg xmlns="http://www.w3.org/2000/svg" id="next${i}" viewBox="0 0 960 540"/>`, notes: "", fonts: [], warnings: [] }),
      } });
      viewer.destroy(); // 古いインスタンスの再破棄も新しい表示に触れない
      ready(); await tick();
      check(!!root.querySelector("#next0") && !!root.querySelector("[aria-haspopup=menu]"), `${target}: 古い書体の完了後もページと操作部品を戻す`);
      next.next();
      check(!!root.querySelector("#next1"), `${target}: 再マウント後に操作できる`);
      root.focus(); next.destroy();
    }
  });
});

test.skipIf(!existsSync(CHROME))("文書の更新中は前のページと目次を保ち、最新の書体が揃ったときだけ差し替える", async () => {
  await inBrowser(async (_, mountDocument) => {
    const root = document.getElementById("root")!, done: (() => void)[] = [];
    const input = (title: string, count: number) => ({ deck: {
      format: "kumu-scene/1", title, pageSize: { w: 600, h: 800 }, pages: Array.from({ length: count }, () => ({ nodes: [] })),
    } as never });
    const viewer = mountDocument(root, input("A", 2), { renderer: {
      ready: () => new Promise((resolve) => done.push(() => resolve({}))),
      pageCount: (deck) => deck.pages.length,
      renderPage: (deck) => ({ svg: `<svg data-title="${deck.title}"></svg>`, notes: "", fonts: [], warnings: [] }),
    } });
    const check = async (title: string, count: number) => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      if (root.querySelector("strong")?.textContent !== title || root.querySelectorAll("nav button").length !== count ||
          root.querySelectorAll(`svg[data-title="${title}"]`).length !== count) throw new Error(title);
    };
    done[0]!(); await check("A", 2);
    viewer.update(input("B", 3)); await check("A", 2);
    viewer.update(input("C", 1));
    done[1]!(); await check("A", 2);
    done[2]!(); await check("C", 1);
    viewer.destroy();
  });
}, 60_000);

test.skipIf(!existsSync(CHROME))("base があっても URL 同期とページリンクは現在の文書を離れない", async () => {
  await inBrowser(async (_, mountDocument) => {
    const root = document.getElementById("root")!, url = location.href;
    root.style.cssText = "width:320px;height:420px";
    const base = document.createElement("base");
    base.href = "https://example.invalid/app/";
    document.head.append(base);
    const viewer = mountDocument(root, { deck: {
      format: "kumu-scene/1", title: "文書", pageSize: { w: 600, h: 800 }, pages: [{ nodes: [] }, { nodes: [] }],
    } as never }, { syncHash: true, renderer: {
      ready: async () => ({}), pageCount: (deck) => deck.pages.length,
      renderPage: () => ({ svg: '<svg><a href="#p2"><text>次へ</text></a></svg>', notes: "", fonts: [], warnings: [] }),
    } });
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (location.href !== url + "#p1") throw new Error(location.href);
    const link = root.querySelector("a")!;
    for (const options of [{ ctrlKey: true }, { metaKey: true }, { button: 1 }]) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      const event = new MouseEvent(options.button ? "auxclick" : "click", { bubbles: true, cancelable: true, ...options });
      // ブラウザーに渡る直前で確認し、テスト中に別タブを開かない。
      let cancelled = true;
      document.addEventListener(event.type, (e) => { cancelled = e.defaultPrevented; e.preventDefault(); }, { once: true });
      link.dispatchEvent(event);
      if (cancelled || link.getAttribute("href") !== url + "#p2" || location.href !== url + "#p1") throw new Error("別タブのリンク");
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
    link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (location.href !== url + "#p2" || root.querySelector("input")?.value !== "2") throw new Error(location.href);
    viewer.destroy();
  });
}, 60_000);

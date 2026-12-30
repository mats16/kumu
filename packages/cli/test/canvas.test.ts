import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { compileCanvas } from "@kumu/canvas-core/compile-canvas";
import { renderCanvasToSvg } from "@kumu/render/canvas-svg";
import { toCanvasHtml } from "@kumu/render/html";
import { imagePixels } from "@kumu/render/raster";
import { renderCanvasImage } from "../src/canvas-api.ts";
import { main } from "../src/cli.ts";
import { canvasLive } from "../src/live/server/canvas.ts";
import { createLocalApp } from "../src/live/server/app.ts";
import { listen } from "../src/live/server/listen.ts";
import { CHROME, ROOT, firstSession, japaneseHome, liveEvents, openChrome, startLive } from "./live-server.ts";
const input = () => ({ apiVersion: "canvas/v1", kind: "canvas", name: "図", layout: "mindmap", nodes: [{ id: "a", type: "card", title: "根" }, { id: "b", type: "card", title: "枝" }], edges: [{ id: "ab", from: "a", to: "b" }] });

test("角丸カードの帯は左も上もカードの角と同じ半径で切り抜く", async () => {
  for (const side of ["left", "top"]) {
    const { canvas, diagnostics } = await compileCanvas({ ...input(), nodes: [
      { id: "a", type: "card", title: "A", shape: "round-rectangle", accentBar: { side, color: "ACCENT" } },
    ], edges: [] });
    expect(diagnostics.some((d) => d.message.includes("accentBar"))).toBe(false);
    const svg = renderCanvasToSvg(canvas!);
    expect(svg).toContain('rx="10.8"');
    expect(svg).toContain('M2.41 4V4A10.8 10.8 0 0 1 10.8 0H');
    expect(svg.includes("matrix(0 1 1 0 0 0)")).toBe(side === "left");
  }
});

test("角丸の半径が短辺の半分を超えても帯とカードの円弧を揃える", async () => {
  for (const [side, w, h] of [["top", 3, 0.5], ["left", 0.5, 3]] as const) {
    const { canvas } = await compileCanvas({ ...input(), theme: { cornerRadius: 0.5 }, nodes: [
      { id: "a", type: "card", w, h, shape: "round-rectangle", accentBar: { side, color: "ACCENT" } },
    ], edges: [] });
    const svg = renderCanvasToSvg(canvas!);
    expect(svg).toContain('rx="18"');
    expect(svg).toContain("A18 18");
  }
});

test("帯のないカードの半径は短辺で制限しない", async () => {
  const { canvas } = await compileCanvas({ ...input(), theme: { cornerRadius: 0.5 }, nodes: [
    { id: "a", type: "card", w: 3, h: 0.5, shape: "round-rectangle" },
  ], edges: [] });
  expect(renderCanvasToSvg(canvas!)).toContain('rx="36"');
});

test("半径ゼロや四角のカードでも帯を幅に収める", async () => {
  for (const shape of ["round-rectangle", "rectangle", undefined]) {
    const { canvas } = await compileCanvas({ ...input(), theme: { cornerRadius: 0 }, nodes: [
      { id: "a", type: "card", w: 0.03, h: 1, ...(shape ? { shape } : {}), accentBar: { side: "left", color: "ACCENT" } },
    ], edges: [] });
    const shapes = canvas!.nodes[0]!.nodes.filter((n) => n.kind === "shape");
    expect(shapes[1]!.rect.w).toBeCloseTo(2.16);
  }
});

test.each(["mindmap", "flow", "whiteboard"])("Canvas スキルの見本 %s は指摘なしで描ける", async (name) => {
  const source = JSON.parse(readFileSync(join(ROOT, "skills/kumu-canvas/examples", name + ".json"), "utf8"));
  const { canvas, diagnostics } = await compileCanvas(source);
  expect(diagnostics).toEqual([]);
  const warnings: string[] = [];
  expect(renderCanvasToSvg(canvas!, { warnings })).toContain("data-canvas-item");
  expect(warnings).toEqual([]);
});

test("Canvas は 7 種類の箱を同じ平面に描き、入力を変更せず数値・文字・画像を保つ", async () => {
  const nodes = [
    { id: "card", type: "card", title: "見出し", items: [{ title: "メモ", text: "[詳しく](https://example.com/)" }] },
    { id: "stat", type: "stat", value: "85", unit: "%" },
    { id: "code", type: "code", src: "sample.ts", lines: [2, 2] },
    { id: "image", type: "image", src: "asset:photo.png", h: 1, alt: "写真" },
    { id: "table", type: "table", rows: [[{ text: "結合", rowspan: 2 }, "右上"], ["右下"]] },
    { id: "gantt", type: "gantt", periods: ["1月"], rows: [{ name: "作業", bars: [{ from: 1, to: 1, text: "納品" }] }] },
    { id: "bars", type: "bars", items: [{ name: "実績", value: 123 }], lineChart: { values: [456] } },
  ];
  const before = structuredClone(nodes);
  const result = await compileCanvas({ ...input(), layout: "flow", nodes, edges: [] }, {
    assetsDirs: ["icons"], files: { "sample.ts": "省略する行\nx < y", "icons/photo.png": "画像" },
  });
  expect(result.canvas, JSON.stringify(result.diagnostics)).not.toBeNull();
  expect(nodes).toEqual(before);
  const svg = renderCanvasToSvg(result.canvas!, { resolveImage: (ref) => ref.endsWith("/icons/photo.png") ? "https://example.com/photo.png" : null });
  for (const text of ["詳しく", 'href="https://example.com/"', "85 %", "x &#60; y", "example.com/photo.png", "結合", "右下", "納品", "123 / 456"])
    expect(svg).toContain(text);
  expect(svg).not.toContain("省略する行");
});

test("Canvas の曲線・切り出し・画像の代替・危ないリンクの除去を SVG で確認できる", async () => {
  const canvas = (await compileCanvas({ ...input(), nodes: [...input().nodes, { id: "photo", type: "image", src: "https://example.com/image.png", w: 2, h: 1 }], edges: [...input().edges, { id: "ap", from: "a", to: "photo" }] })).canvas!;
  const warnings: string[] = [], svg = renderCanvasToSvg(canvas, { warnings });
  expect(svg).toMatch(/<path d="M[^\"]+C/); expect(warnings).toContain("Could not draw image: https://example.com/image.png");
  expect(renderCanvasToSvg(canvas, { crop: "a" })).toContain(`width="${Math.round((canvas.nodes[0]!.rect.w + 24) * 100) / 100}"`);
  expect(() => renderCanvasToSvg(canvas, { crop: "../absent" })).toThrow("id");
  const data = await renderCanvasImage(canvas, { fonts: [], format: "svg" });
  expect(new TextDecoder().decode(data.data)).toContain("<svg"); expect(data.scale).toBe(2);
  const linked = (await compileCanvas({ ...input(), nodes: [{ id: "a", type: "card", text: "[危険](javascript:alert(1))" }], edges: [] })).canvas!;
  expect(renderCanvasToSvg(linked)).not.toContain('href="javascript:');
});

test("Canvas CLI は schema と出力先・未知オプションを Google なしで扱う", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-canvas-cli-")), file = join(dir, "canvas.json");
  writeFileSync(file, JSON.stringify(input()));
  try {
    await expect(main(["render", file])).rejects.toThrow("--out");
    await expect(main(["render", file, "--out", dir, "--cropp", "a"])).rejects.toThrow("--crop");
    await expect(main(["apply", file])).rejects.toThrow("Canvas");
    const child = Bun.spawnSync([process.execPath, "packages/cli/src/cli.ts", "schema", "canvas"], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
    expect(child.exitCode).toBe(0); expect(JSON.parse(child.stdout.toString()).properties.apiVersion.const).toBe("canvas/v1");
    await main(["render", file, "--out", dir, "--format", "svg"]);
    expect(readFileSync(join(dir, "canvas.svg"), "utf8")).toContain("data-canvas-item");
    await main(["render", file, "--out", dir]);
    expect(readFileSync(join(dir, "canvas.webp")).subarray(8, 12).toString()).toBe("WEBP");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("Canvas の既定 WebP と PNG は全体・切り出しを指定寸法で描く", async () => {
  const canvas = (await compileCanvas(input())).canvas!;
  for (const format of [undefined, "webp", "png"] as const) for (const crop of [undefined, "a"]) {
    const result = await renderCanvasImage(canvas, { fonts: [], format, crop });
    const decoded = await imagePixels(result.data);
    expect([decoded.width, decoded.height]).toEqual([result.width, result.height]);
    if (format !== "png") expect(new TextDecoder().decode(result.data.subarray(8, 12))).toBe("WEBP");
  }
});

test("bent の折れ曲がりを丸め、短い区間では角丸を収まる大きさにする", async () => {
  const c = (await compileCanvas(input())).canvas!;
  const svg = renderCanvasToSvg({ ...c, edges: [{ ...c.edges[0]!, curved: false, points: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 40 }, { x: 100, y: 40 }] }] });
  expect(svg).toContain("L38 0Q50 0 50 12L50 28Q50 40 62 40L100 40");
  const short = renderCanvasToSvg({ ...c, edges: [{ ...c.edges[0]!, curved: false, points: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }] }] });
  expect(short).toContain("M0 0L2 0Q4 0 4 2L4 4");
  expect(short).not.toContain("NaN");
});

test.skipIf(!existsSync(CHROME))("Canvas のブラウザーコンパイル・曲線・パン・ピンチ・更新・破棄は厳しい CSP で動く", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-canvas-browser-"));
  try {
    const entry = join(dir, "entry.ts");
    writeFileSync(entry, `
      import { compileCanvas } from ${JSON.stringify(join(ROOT, "packages/canvas-core/src/compile-canvas.ts"))};
      import { mountCanvasViewer } from ${JSON.stringify(join(ROOT, "packages/viewer/src/canvas/canvas-viewer.ts"))};
      window.runCanvasTest = async () => {
        const check = (ok, why) => { if (!ok) throw new Error(why); };
        const input = ${JSON.stringify(input())};
        let copied, copyDone;
        const copyReady=new Promise(resolve=>copyDone=resolve);
        Object.defineProperty(navigator,"clipboard",{configurable:true,value:{write:async items=>{copied=await items[0].getType("image/png");copyDone()}}});
        const compiled = await compileCanvas(input); check(compiled.canvas, JSON.stringify(compiled.diagnostics));
        let clicked = false;
        const root = document.getElementById("root"), viewer = mountCanvasViewer(root, { canvas: compiled.canvas }, { webFonts: false, onTitleClick: () => clicked = true });
        await viewer.ready;
        check(root.querySelector(".kumu-canvas-brand"), "既定ではロゴを表示する");
        const title = root.querySelector("button.kumu-canvas-title").getBoundingClientRect();
        document.elementFromPoint(title.x + title.width / 2, title.y + title.height / 2).click();
        check(clicked, "タイトルにクリックが届かない");
        const svg = root.querySelector("svg"), a = root.querySelector('[data-canvas-item="a"]');
        check(getComputedStyle(root.firstElementChild).backgroundColor === "rgb(249, 247, 244)", "cream background");
        check(getComputedStyle(root.firstElementChild).backgroundImage.includes("radial-gradient"), "dot grid");
        check(getComputedStyle(svg.querySelector("text")).userSelect === "none", "canvas text cannot be selected while panning");
        check(root.querySelector('[aria-label="全体を表示"]'), "fit control");
        const info = root.querySelector('[aria-label="ボード情報"]').getBoundingClientRect();
        const controls = root.querySelector('[aria-label="表示倍率"]').getBoundingClientRect();
        check(info.width > info.height * 3, "horizontal board bar");
        check(controls.right > root.getBoundingClientRect().right - 30, "bottom right zoom controls");
        check(!svg.querySelector(':scope > g > rect'), "no finite background");
        for (const button of root.querySelector('[aria-label="表示倍率"]').querySelectorAll('button')) {
          check(getComputedStyle(button).backgroundColor === "rgba(0, 0, 0, 0)", "zoom default background");
          button.focus();
          check(getComputedStyle(button).backgroundColor === "rgb(237, 242, 245)", "zoom focus highlight");
          button.blur();
          check(getComputedStyle(button).backgroundColor === "rgba(0, 0, 0, 0)", "zoom focus leaves");
        }
        const controlsBefore = viewer.viewport.scale;
        root.querySelector('[aria-label="拡大"]').click();
        check(viewer.viewport.scale > controlsBefore, "zoom control");
        root.querySelector('[aria-label="全体を表示"]').click();
        check(root.querySelector('[data-canvas-edge] path').getAttribute("d").includes("C"), "curve");
        const before = viewer.viewport;
        svg.dispatchEvent(new WheelEvent("wheel", {deltaX:32,deltaY:48,clientX:100,clientY:100,cancelable:true}));
        check(viewer.viewport.scale === before.scale && viewer.viewport.x === before.x - 32 && viewer.viewport.y === before.y - 48, "two finger scroll pans");
        svg.dispatchEvent(new WheelEvent("wheel", {deltaY:-100,ctrlKey:true,clientX:100,clientY:100,cancelable:true}));
        check(Math.abs(viewer.viewport.scale / before.scale - Math.exp(0.4)) < 0.00001, "double pinch zoom speed");
        const zoomed = viewer.viewport;
        root.firstElementChild.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
        check(viewer.viewport.x !== zoomed.x, "keyboard pan");
        svg.setPointerCapture = () => {};
        svg.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 1, clientX: 100, clientY: 100 }));
        svg.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 2, clientX: 200, clientY: 100 }));
        svg.dispatchEvent(new PointerEvent("pointermove", { pointerId: 2, clientX: 250, clientY: 100 }));
        check(Math.abs(viewer.viewport.scale / zoomed.scale - 2.25) < 0.00001, "double touch pinch speed");
        const pinched = viewer.viewport;
        svg.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, clientX: 120, clientY: 130 }));
        svg.dispatchEvent(new PointerEvent("pointermove", { pointerId: 2, clientX: 270, clientY: 130 }));
        check(Math.abs(viewer.viewport.scale - pinched.scale) < 0.00001 && Math.abs(viewer.viewport.x - pinched.x - 20) < 0.00001 && Math.abs(viewer.viewport.y - pinched.y - 30) < 0.00001, "two finger touch pan");
        svg.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1 }));
        svg.dispatchEvent(new PointerEvent("pointerup", { pointerId: 2 }));
        const viewport = JSON.stringify(viewer.viewport);
        const label = a.querySelector("text");
        const next = await compileCanvas({...input,nodes:[...input.nodes,{id:"c",type:"card",title:"追加"}],edges:[...input.edges,{id:"ac",from:"a",to:"c"}]});
        viewer.update({ canvas: next.canvas });
        check(root.querySelector('[data-canvas-item="a"]') === a, "keyed DOM");
        check(label && a.querySelector("text") === label, "移動だけなら文字も再利用する");
        check(JSON.stringify(viewer.viewport) === viewport, "viewport");
        check(root.querySelector('[data-canvas-item="c"]'), "new node");
        check(a.getAnimations().length > 0, "movement animation");
        check(a.getAnimations().some(animation => animation.effect.getKeyframes().some(frame => typeof frame.transform === "string" && frame.transform.includes("px"))), "valid CSS transform");
        const optionMenu = root.querySelector("details"), menuButtons = [...optionMenu.querySelectorAll("button")];
        optionMenu.querySelector("summary").click(); check(optionMenu.open,"options dropdown");
        check(menuButtons[0].textContent === "画像をダウンロード", "download label");
        await new Promise(requestAnimationFrame);
        menuButtons[0].focus();
        check(getComputedStyle(menuButtons[0]).backgroundColor === "rgb(237, 242, 245)", "menu focus highlight: " + getComputedStyle(menuButtons[0]).backgroundColor + ":" + menuButtons[0].matches(":focus") + ":" + optionMenu.open);
        menuButtons[0].blur();
        check(getComputedStyle(menuButtons[0]).backgroundColor === "rgba(0, 0, 0, 0)", "menu default background");
        menuButtons[1].focus();
        check(getComputedStyle(menuButtons[1]).backgroundColor === "rgb(237, 242, 245)", "menu focus highlight");
        check(getComputedStyle(menuButtons[0]).backgroundColor === "rgba(0, 0, 0, 0)", "highlight only focused action");
        menuButtons[1].blur();
        check(getComputedStyle(menuButtons[1]).backgroundColor === "rgba(0, 0, 0, 0)", "menu focus leaves");
        let downloaded, filename;
        const makeUrl = URL.createObjectURL, anchorClick = HTMLAnchorElement.prototype.click;
        const downloadReady = new Promise(resolve=>{
          URL.createObjectURL=blob=>{downloaded=blob;return makeUrl(blob)};
          HTMLAnchorElement.prototype.click=function(){filename=this.download;resolve()};
        });
        menuButtons[0].click(); await downloadReady;
        URL.createObjectURL=makeUrl;HTMLAnchorElement.prototype.click=anchorClick;
        const bytes=new DataView(await downloaded.arrayBuffer());
        check(downloaded.type==="image/png" && bytes.getUint32(16)>0 && bytes.getUint32(20)>0 && filename.endsWith(".png"),"PNG download");
        await Promise.resolve();await Promise.resolve();
        optionMenu.querySelector("summary").click(); menuButtons[1].click();
        await copyReady;
        check(copied?.type==="image/png","PNG clipboard copy");
        viewer.destroy(); check(!root.children.length, "destroy");
        const remounted = mountCanvasViewer(root, { canvas: compiled.canvas }, { webFonts: false, hideLogo: true });
        check(root.querySelector(".kumu-canvas-heading").textContent === compiled.canvas.title && !root.querySelector(".kumu-canvas-brand") && root.querySelector(".kumu-canvas-mark").getBoundingClientRect().width > 0, "ロゴを隠し、アイコンと名前を残す");
        viewer.destroy(); viewer.fit(); viewer.update({ canvas: compiled.canvas });
        check(root.querySelector('[data-canvas-item="a"]'), "破棄したビューアーは次の表示を変えない");
        check(!root.querySelector(".kumu-canvas-layout"), "配置済みの図には切り替えを出さない");
        const interactive = await compileCanvas(input, { layoutControls: true });
        class Layout {
          #source = interactive.layoutControls;
          get layout() { return this.#source.layout; }
          get direction() { return this.#source.direction; }
          resolve(view) { return this.#source.resolve(view); }
        }
        remounted.update({canvas: interactive.canvas, layoutControls: new Layout()});
        const [map, flow, direction] = root.querySelectorAll(".kumu-canvas-layout button");
        root.style.width = "360px";
        const failCopy = async message => {
          navigator.clipboard.write = async () => { throw new Error(message); };
          root.querySelector("summary").click();
          root.querySelector(".kumu-canvas-actions button:last-child").click();
          await new Promise(requestAnimationFrame);
          const status = root.querySelector('[role="status"]');
          check(status.offsetHeight && status.textContent.includes(message), "書き出しエラー");
        };
        await failCopy("clipboard unavailable ".repeat(5));
        const switchTo = async button => {
          const rect = button.getBoundingClientRect();
          const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
          check(button.contains(hit), "狭幅で配置ボタンが隠れている");
          button.click();
          for (let i = 0; i < 120 && flow.disabled; i++) await new Promise(requestAnimationFrame);
          check(!flow.disabled, "配置の計算が終わらない");
        };
        check(direction.disabled && map.ariaPressed === "true", "最初はマインドマップ");
        await switchTo(flow);
        check(!direction.disabled && flow.ariaPressed === "true", "フローに切り替え");
        const branch = root.querySelector('[data-canvas-item="b"]');
        const right = branch.getAttribute("transform");
        const board = root.querySelector(".kumu-canvas-board");
        board.dispatchEvent(new WheelEvent("wheel", {ctrlKey:true, deltaY:-400, cancelable:true}));
        board.dispatchEvent(new WheelEvent("wheel", {deltaX:900, cancelable:true}));
        check(remounted.viewport.x < 0, "拡大して右へ移動");
        await switchTo(direction);
        check(remounted.viewport.x > 0 && remounted.viewport.y > 0, "方向変更後に全体を表示");
        check(direction.dataset.direction === "down" && branch.getAttribute("transform") !== right, "縦に再配置");
        board.dispatchEvent(new WheelEvent("wheel", {deltaY:900, cancelable:true}));
        await switchTo(map);
        check(remounted.viewport.y > 0, "マインドマップへの切り替え後に全体を表示");
        check(direction.disabled && map.ariaPressed === "true", "マインドマップに戻る");
        remounted.update(await compileCanvas({...input, layout:"flow", edges:[]}, { layoutControls:true }));
        board.dispatchEvent(new WheelEvent("wheel", {deltaX:32, cancelable:true}));
        const beforeFailure = remounted.viewport;
        await switchTo(map);
        check(remounted.viewport.x === beforeFailure.x, "切り替え失敗時は表示位置を維持");
        check(root.querySelector('[role="alert"]') && flow.ariaPressed === "true", "木にできない図を維持");
        await failCopy("clipboard denied");
        check(root.querySelector('[role="alert"]').offsetHeight, "配置エラーも表示");
        await switchTo(flow);
        direction.click();
        remounted.update(compiled);
        await new Promise(requestAnimationFrame);
        check(!root.querySelector(".kumu-canvas-layout, [role=alert]"), "更新前の配置を破棄");
        remounted.destroy();
        return "pass";
      };
    `);
    const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "iife", minify: true }); expect(build.success).toBe(true);
    const js = await build.outputs[0]!.text();
    expect(js).not.toMatch(/require\(["']node:/);
    writeFileSync(join(dir, "bundle.js"), js);
    // SDK の利用者と同じく viewer.css をファイルで読み、インラインの style 要素は許さない
    writeFileSync(join(dir, "viewer.css"), await (await Bun.build({ entrypoints: [join(ROOT, "packages/viewer/src/viewer.css")] })).outputs[0]!.text());
    const html = join(dir, "index.html");
    writeFileSync(html, '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'; style-src \'unsafe-inline\'; style-src-elem \'self\'; font-src data:; img-src data:"><link rel="stylesheet" href="viewer.css"><div id="root" style="height:540px;width:960px"></div><script src="bundle.js"></script>');
    // 遷移中のレンダラーにフォーカスを強制しない。読み込み後にタブをアクティブにしてから検証を始める。
    const chrome = await openChrome(join(dir, "profile"));
    try {
      await chrome.open(pathToFileURL(html).href);
      await chrome.send("Page.bringToFront");
      expect(await chrome.evaluate("window.runCanvasTest()")).toBe("pass");
    } finally { await chrome.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 40_000);

test("単一 HTML は Canvas と画像を埋め込み、書体は Google Fonts から読み、スクリプト終端をエスケープする", async () => {
  const canvas = (await compileCanvas({ ...input(), name: '</script><script>alert(1)</script>' })).canvas!;
  const html = toCanvasHtml(canvas);
  expect(html).toContain('"canvas":'); expect(html).toContain('\\u003c/script>');
  expect(html).not.toContain('<script>alert(1)</script>'); expect(html).toContain("Content-Security-Policy");
  expect(/<style>(.*?)<\/style>/s.exec(html)![1]).not.toContain("@font-face");
  expect(html).toContain("https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src https://fonts.gstatic.com;");
});


const startCanvasLive = (file: string, ...flags: string[]) => startLive(["live", file, "--port", "0", "--no-open", ...flags], { home: japaneseHome(dirname(file)) });
const poll = (args: string[]) => {
  const child = Bun.spawnSync([process.execPath, "packages/cli/src/cli.ts", "live-poll", ...args], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
  if (child.exitCode !== 0) throw new Error(child.stderr.toString());
  return JSON.parse(child.stdout.toString());
};
const withNode = (title: string) => ({ ...input(), nodes: [...input().nodes, { id: "c", type: "card", title }], edges: [...input().edges, { id: "ac", from: "a", to: "c" }] });

test.skipIf(!existsSync(CHROME))("Canvas の表示だけを切り替え、木にできないときは元の図を残す", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-layout-")), file = join(dir, "canvas.json");
  const original = JSON.stringify(withNode("枝2"));
  writeFileSync(file, original);
  const srv = await startCanvasLive(file);
  const chrome = await openChrome(join(dir, "profile"));
  try {
    await chrome.open(srv.url);
    await chrome.until(`document.querySelector('.kumu-canvas-layout > button')?.disabled`, "マインドマップで方向が有効");
    expect(await chrome.evaluate<boolean>(`(() => {
      const toggle = document.querySelector('.kumu-canvas-layout-toggle');
      return parseFloat(getComputedStyle(toggle).borderRadius) >= toggle.offsetHeight / 2 &&
        [...document.querySelectorAll('.kumu-canvas-layout button')].every(b => b.offsetWidth === b.offsetHeight && getComputedStyle(b).borderRadius === '50%');
    })()`)).toBe(true);
    const directionColor = "getComputedStyle(document.querySelector('.kumu-canvas-layout > button')).backgroundColor";
    const disabledColor = await chrome.evaluate<string>(directionColor);
    await chrome.click('.kumu-canvas-layout-toggle button:last-child');
    await chrome.until(`document.querySelector('.kumu-canvas-layout > button:enabled') !== null`, "フローに切り替わらない");
    expect(await chrome.evaluate<boolean>(`(() => {
      const [map, flow, arrow] = [...document.querySelectorAll('.kumu-canvas-layout button')].map(b => getComputedStyle(b));
      return map.color !== flow.color && arrow.color === 'rgb(255, 255, 255)' && arrow.backgroundColor !== flow.color;
    })()`)).toBe(true);
    const rightColor = await chrome.evaluate<string>(directionColor);
    expect(rightColor).not.toBe(disabledColor);
    const axis = (id: string, axis: string) => `document.querySelector('[data-canvas-item="${id}"]').transform.baseVal.getItem(0).matrix.${axis}`;
    expect(await chrome.evaluate<boolean>(`${axis("b", "e")} > ${axis("a", "e")}`)).toBe(true);
    await chrome.click('.kumu-canvas-layout > button');
    await chrome.until(`${axis("b", "f")} > ${axis("a", "f")} && ${axis("b", "e")} !== ${axis("c", "e")}`, "縦にならない");
    const downColor = await chrome.evaluate<string>(directionColor);
    expect([disabledColor, rightColor]).not.toContain(downColor);
    expect(readFileSync(file, "utf8")).toBe(original);
    await chrome.click("button.kumu-canvas-title");
    await chrome.until('!!document.querySelector("dialog[open] input")', "名前を編集できない");
    await chrome.send("Input.insertText", { text: "更新" });
    await chrome.click("dialog [type=submit]");
    await chrome.until('!document.querySelector("dialog[open]") && document.querySelector(".kumu-canvas-title").textContent.includes("更新")', "配置プレビューに名前が反映されない");
    expect(await chrome.evaluate<string>(directionColor)).toBe(downColor);
    expect(JSON.parse(readFileSync(file, "utf8")).layout).toBe("mindmap");
    writeFileSync(file, "{");
    await chrome.until(`!!document.querySelector('.live-canvas-error')`, "保存エラーが出ない");
    await chrome.click('.kumu-canvas-layout > button');
    await chrome.until(`document.querySelector('.live-layout-error')?.textContent.includes('修正して保存')`, "保存エラーの解消方法が出ない");
    expect(await chrome.evaluate<string>(directionColor)).toBe(downColor);
    writeFileSync(file, original);
    await chrome.until(`!document.querySelector('.live-canvas-error') && document.querySelector('.kumu-canvas-layout > button').disabled`, "再ビルドで原稿の配置に戻らない");
    await chrome.click('.kumu-canvas-layout-toggle button:last-child');
    await chrome.until(`!!document.querySelector('.kumu-canvas-layout > button:enabled')`, "復旧後にフローに切り替わらない");
    await chrome.click('.kumu-canvas-layout-toggle button:first-child');
    await chrome.until(`document.querySelector('.kumu-canvas-layout-toggle button:first-child[aria-pressed=true]:enabled') !== null`, "マインドマップに戻らない");
    expect(readFileSync(file, "utf8")).toBe(original);
    await chrome.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 800, deviceScaleFactor: 1, mobile: false });
    expect(await chrome.evaluate<boolean>(`(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      const title = rect('.kumu-canvas-title'), controls = rect('.kumu-canvas-layout');
      return title.width > 0 && title.right <= controls.left && controls.right <= rect('.live-settings-button').left && rect('.live-settings-button').right < rect('.kumu-canvas-menu').left;
    })()`)).toBe(true);
    writeFileSync(file, JSON.stringify({ ...input(), layout: "flow", edges: [] }));
    await chrome.until(`!document.querySelector('[data-canvas-item="c"]')`, "保存が画面に届かない");
    await chrome.click('.kumu-canvas-layout-toggle button:first-child');
    await chrome.until(`document.querySelector('.live-layout-error')?.textContent.includes('根')`, "木にできない理由が出ない");
    expect(await chrome.evaluate<boolean>(`!!document.querySelector('.kumu-canvas-layout-toggle button:last-child[aria-pressed=true]') && !!document.querySelector('[data-canvas-item="b"]')`)).toBe(true);
  } finally { await chrome.close(); await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 60_000);

test.skipIf(!existsSync(CHROME))("Canvas の live は保存で同じ画面を更新し、倍率・DOM・失敗前の図を保つ", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-canvas-live-update-")), file = join(dir, "canvas.json");
  writeFileSync(file, JSON.stringify(input()));
  const srv = await startCanvasLive(file);
  const chrome = await openChrome(join(dir, "profile"));
  try {
    await chrome.open(srv.url);
    await chrome.until(`!!document.querySelector('[data-canvas-item="a"]')`, "図が出ない");
    expect(await chrome.evaluate<boolean>(`!!document.querySelector('form[aria-label="Claude への指示"]')`)).toBe(true);
    await chrome.evaluate(`(()=>{window.kept=1;const root=document.getElementById('kumu-root'),svg=root.querySelector('svg');window.item=root.querySelector('[data-canvas-item="a"]');
      svg.dispatchEvent(new WheelEvent('wheel',{deltaY:-200,ctrlKey:true,clientX:180,clientY:180,cancelable:true}));window.before=window.item.parentElement.getAttribute('transform')})()`);
    writeFileSync(file, JSON.stringify(withNode("追加")));
    await chrome.until(`!!document.querySelector('[data-canvas-item="c"]')`, "保存が画面に届かない");
    expect(await chrome.evaluate<boolean>(`window.item.parentElement.getAttribute('transform')===window.before`)).toBe(true);
    expect(await chrome.evaluate<boolean>(`document.querySelector('[data-canvas-item="a"]')===window.item`)).toBe(true);
    const broken = withNode("追加");
    delete (broken.nodes[0] as { id?: string }).id;
    writeFileSync(file, JSON.stringify(broken));
    await chrome.until(`document.querySelector('.live-preview-alert')?.textContent.includes('選択なし') && !!document.querySelector('.live-canvas-error')?.textContent`, "組めない理由を出さない");
    expect(await chrome.evaluate<boolean>(`!!document.querySelector('[data-canvas-item="c"]')`)).toBe(true);
    const links = await chrome.evaluate<number>(`document.querySelectorAll('link[data-kumu-font]').length`);
    writeFileSync(file, JSON.stringify({ ...withNode("追加"), nodes: [{ id: "a", type: "card", title: "変更後", text: "本文は通常の太さ" }, ...withNode("追加").nodes.slice(1)] }));
    await chrome.until(`document.querySelector('.live-preview-alert')?.textContent === '' && !document.querySelector('.live-canvas-error')`, "復旧後もエラーが残った");
    await chrome.until(`document.querySelectorAll('link[data-kumu-font]').length>${links}`, "書体が変わっても書体を読まない");
    expect(await chrome.evaluate<number>(`window.kept`)).toBe(1); // ページを読み直さない
  } finally { await chrome.close(); await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 60_000);

test("Canvas の指示は画像の描画中に原稿が変わっても、その図を組んだハッシュを保つ", async () => {
  const canvas = (await compileCanvas(input())).canvas!;
  let current = { canvas, view: { layout: "mindmap", direction: "right", preview: false } as const, baseHash: "sha256:before", revision: "before" }, release!: () => void, started!: () => void;
  const rendering = new Promise<void>((resolve) => { started = resolve; });
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const live = canvasLive({ file: "/canvas.json", current: () => current, preview: async () => current, image: async () => { started(); await pending; return new Uint8Array([1]); } });
  const server = await listen(), app = createLocalApp(() => server.port, server.refreshBrand);
  live.routes(app, { signal: new AbortController().signal, url: server.url + "canvas", rebuild: async () => {}, sendState() {} });
  server.mount("canvas", app, () => false, () => {});
  const url = `${server.url}api/canvas/feedback`, next = `${server.url}api/canvas/feedback/next`;
  try {
    const sent = fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: "直して", ids: ["a"], revision: "before" }) });
    await rendering;
    let disposed = false;
    expect(() => server.mount("canvas", app, () => false, () => { disposed = true; })).toThrow("処理中の操作");
    expect(disposed).toBe(true);
    expect(() => server.checkSwitch("slides")).not.toThrow();
    current = { ...current, baseHash: "sha256:after", revision: "after" };
    release();
    expect((await sent).status).toBe(200);
    expect((await (await fetch(next)).json()).feedback.baseHash).toBe("sha256:before");
    const stale = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: "古い画面からの指示", ids: ["a"], revision: "before" }) });
    expect(stale.status).toBe(409);
    expect((await stale.json()).error).toContain("画面の更新を待って");
    current = { ...current, baseHash: "sha256:before" };
    for (const revision of ["before", undefined]) {
      const stale = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: "依存ファイルだけ変わった画面", ids: ["a"], revision }) });
      expect(stale.status).toBe(409);
    }
  } finally { release(); await server.close(); }
});

test("Canvas の live は既定で Claude を使い、live-poll を受け付けない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-canvas-live-nochat-")), file = join(dir, "canvas.json");
  writeFileSync(file, JSON.stringify(input()));
  const srv = await startCanvasLive(file);
  let stream: Awaited<ReturnType<typeof liveEvents>> | undefined;
  try {
    const poll = await fetch(srv.origin + "/api/canvas/feedback/next");
    expect(poll.status).toBe(404);
    expect((await poll.json()).error).toContain("--feedback");
    expect(await srv.waitLines(1)).toEqual([{ url: srv.url }]); // live-poll は不要
    stream = await liveEvents(srv.url);
    const first = await stream.next("session");
    expect(first).toMatchObject({ kind: "canvas", mode: "claude", error: "" });
    writeFileSync(file, JSON.stringify(withNode("保存で追加")));
    const changed = await stream.next("session", (s) => s.input.revision !== first.input.revision);
    expect(changed.error).toBe("");
    expect(changed.input.canvas.nodes.some((node: { id: string }) => node.id === "c")).toBe(true);
  } finally {
    try { await stream?.close(); }
    finally { await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
  }
}, 30_000);

test("Canvas の live は指示を受け付け、live-poll が画像付きで受け取り、--ack で完了にする", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-canvas-live-")), file = join(dir, "canvas.json"), out = join(dir, "inbox");
  writeFileSync(file, JSON.stringify(input()));
  await expect(main(["serve", file])).rejects.toThrow("live");
  const srv = await startCanvasLive(file, "--feedback");
  try {
    const shell = await fetch(srv.url);
    expect(await shell.text()).toContain('<script src="/assets/live.js">');
    // SSE・API の同じオリジンと、Web フォントを画像に入れる fetch の両方を許可する
    expect(shell.headers.get("content-security-policy")).toContain("connect-src 'self' https://fonts.gstatic.com");
    expect(await (await fetch(srv.origin + "/assets/live.js")).text()).toContain("Agent に送信");
    const session = await firstSession(srv.url);
    expect(session.mode).toBe("feedback");
    expect((await fetch(srv.origin + "/api/canvas/models", { method: "POST" })).status).toBe(404);
    expect((await srv.waitLines(1))[0].next).toContain(`kumu live-poll ${srv.url} --out `);
    // Canvas の live にはスライドの API がない
    expect((await fetch(srv.origin + "/api/slides/selection")).status).toBe(404);
    const revision = session.input.revision;
    expect(revision).toMatch(/^sha256:/);
    const post = (body: object, headers: Record<string, string> = {}) => fetch(srv.origin + "/api/canvas/feedback", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ revision, ...body }) });
    expect((await post({ prompt: "x", ids: [] }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await post({ prompt: " ", ids: [] })).status).toBe(400);
    const unknown = await post({ prompt: "強調して", ids: ["zz"] });
    expect(unknown.status).toBe(400); expect((await unknown.json()).error).toContain("id「zz」");
    const queued = await (await post({ prompt: "根を強調して", ids: ["a", "a"] })).json();
    expect(queued).toMatchObject({ status: "queued", ids: ["a"] });
    const received = poll([srv.url, "--out", out]);
    expect(received).toMatchObject({ type: "feedback", kind: "canvas", id: queued.id, file, prompt: "根を強調して", ids: ["a"], status: "received" });
    expect(received.view).toEqual({ layout: "mindmap", direction: "right", preview: false });
    expect(received.baseHash).toBe("sha256:" + new Bun.CryptoHasher("sha256").update(readFileSync(file, "utf8")).digest("hex"));
    expect(readFileSync(received.imagePath).subarray(1, 4).toString()).toBe("PNG");
    expect(JSON.parse(readFileSync(received.feedbackPath, "utf8")).ids).toEqual(["a"]);
    expect(poll([srv.url, "--ack", queued.id]).status).toBe("completed");
    expect((await (await fetch(srv.origin + "/api/canvas/feedback/next")).json()).feedback).toBeNull();
    const preview = await (await fetch(srv.origin + "/api/canvas/layout", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ revision, layout: "flow", direction: "down" }),
    })).json();
    expect(preview.canvas.width).not.toBe(session.input.canvas.width);
    const saved = await fetch(srv.origin + "/api/canvas/metadata", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...session.metadata, description: "縦の図" }),
    });
    expect(saved.status).toBe(200);
    const updated = await firstSession(srv.url);
    expect((await post({ prompt: "古い版", revision: preview.revision })).status).toBe(409);
    const whole = await (await post({ prompt: "縦の図", revision: updated.input.viewRevisions["flow:down"], view: received.view })).json();
    const vertical = poll([srv.url, "--out", out]);
    expect(vertical.view).toEqual({ layout: "flow", direction: "down", preview: true });
    const png = await imagePixels(readFileSync(vertical.imagePath));
    expect(png.width).toBe(Math.round(preview.canvas.width * 2));
    expect(poll([srv.url, "--ack", whole.id]).status).toBe("completed");
    // 保存に失敗して図が残るときも、失敗した原稿のハッシュにすり替えない
    const baseHash = updated.metadata.hash;
    writeFileSync(file, "{");
    expect((await post({ prompt: "表示中の図を直して", ids: ["a"], revision: updated.input.revision })).status).toBe(200);
    expect(poll([srv.url, "--out", out])).toMatchObject({ baseHash, view: received.view });
  } finally { await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 40_000);

test("Canvas は保存失敗後の再接続でも最後の図と版を送り、次の保存でエラーを消す", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-canvas-reconnect-")), file = join(dir, "canvas.json");
  writeFileSync(file, JSON.stringify(input()));
  const srv = await startCanvasLive(file, "--feedback");
  let stream: Awaited<ReturnType<typeof liveEvents>> | undefined;
  try {
    stream = await liveEvents(srv.url);
    const first = await stream.next("session");
    writeFileSync(file, JSON.stringify(withNode("再接続前の追加")));
    const changed = await stream.next("session", (s) => s.input.revision !== first.input.revision);
    const layout = (revision: string, direction: string) => fetch(srv.origin + "/api/canvas/layout", {
      method: "POST", headers: { "content-type": "application/json", "X-Kumu-Language": "en" },
      body: JSON.stringify({ revision, layout: "flow", direction }),
    });
    expect((await layout(changed.input.revision, "down")).status).toBe(200);
    await stream.close(); stream = undefined;
    writeFileSync(file, "{");
    stream = await liveEvents(srv.url);
    await stream.next("session", (s) => !!s.error);
    await stream.close(); stream = await liveEvents(srv.url);
    const replay = await stream.next("session");
    expect(replay.error).toBeTruthy();
    expect(replay.input.revision).toBe(changed.input.revision);
    expect(replay.input.buildId).toBe(changed.input.buildId);
    for (const direction of ["down", "right"]) {
      const blocked = await layout(replay.input.revision, direction);
      expect(blocked.status).toBe(409);
      expect((await blocked.json()).error).toContain("Fix the canvas source");
    }
    expect(replay.input.canvas.nodes.some((node: { id: string }) => node.id === "c")).toBe(true);
    const response = await fetch(srv.origin + "/api/canvas/feedback", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: "再接続後の指示", ids: ["c"], revision: replay.input.revision }) });
    expect(response.status).toBe(200);
    writeFileSync(file, JSON.stringify(input()));
    const recovered = await stream.next("session", (s) => !s.error);
    expect(recovered.input.revision).toBe(first.input.revision);
    expect((await layout(recovered.input.revision, "right")).status).toBe(200);
  } finally {
    try { await stream?.close(); }
    finally { await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
  }
}, 30_000);

test.skipIf(!existsSync(CHROME))("Canvas の live は箱のクリックで対象を選び、チャット欄の指示と受信状況を画面に出す", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-canvas-live-ui-")), file = join(dir, "canvas.json");
  writeFileSync(file, JSON.stringify(input()));
  const srv = await startCanvasLive(file, "--feedback");
  const chrome = await openChrome(join(dir, "profile"));
  const { evaluate, until, send } = chrome;
  try {
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `window.liveStatuses=[];const OriginalEvents=window.EventSource;window.EventSource=class extends OriginalEvents{constructor(...args){super(...args);window.stream=this;this.addEventListener('state',event=>window.liveStatuses.push(...JSON.parse(event.data).feedback))}}` });
    await chrome.open(srv.url);
    await until(`!!document.querySelector('[data-canvas-item="a"]')`, "図が出ない");
    await evaluate(`Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'))`);
    expect(await evaluate<number>("window.stream.readyState")).toBe(2);
    await evaluate(`delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))`);
    await until("window.stream.readyState===1", "表示復帰時に再接続しない");
    const form = `document.querySelector('form[aria-label="Agent への指示"]')`, status = `document.querySelector('.live-chat [role=status]')?.textContent`;
    const point = await evaluate<{ hit: string | undefined }>(`(()=>{const r=document.querySelector('[data-canvas-item="a"]').getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return {hit:document.elementFromPoint(x,y)?.closest('[data-canvas-item]')?.dataset.canvasItem}})()`);
    expect(point.hit).toBe("a");
    expect(await evaluate<boolean>(`!!document.querySelector('link[data-kumu-font^="Noto Sans JP"]')`)).toBe(true);
    await chrome.click('[data-canvas-item="a"]');
    await until(`getComputedStyle(document.querySelector('[data-canvas-item="a"]')).filter.includes('drop-shadow(rgb(208, 138, 0)')`, "選んだ箱に印が付かない");
    expect(await evaluate<string>(`${form}.querySelector('button[type=button]').textContent`)).toBe("a ×");
    // Shift+Enter は改行、Enter は送信
    await evaluate(`${form}.querySelector('textarea').focus()`);
    const disabled = `${form}.querySelector('button[type=submit]').disabled`;
    expect(await evaluate<boolean>(disabled)).toBe(true);
    await send("Input.insertText", { text: "根を" }); await chrome.key("Enter", 8);
    expect(await evaluate<boolean>(disabled)).toBe(false); await send("Input.insertText", { text: "強調して" });
    expect(await evaluate<string>(`${form}.querySelector('textarea').value`)).toBe("根を\n強調して");
    // 画像の描画待ちを再現し、待つ間に書いた次の下書きを成功応答で消さない
    await evaluate(`window.originalFetch=window.fetch;window.fetch=async(...args)=>{
      const response=await window.originalFetch(...args);
      if(String(args[0]).endsWith('/api/canvas/feedback')&&args[1]?.method==='POST')await new Promise(resolve=>window.releaseFeedback=resolve);
      return response;
    }`);
    await chrome.key("Enter");
    await until(`!!window.releaseFeedback`, "送信応答を待てない");
    expect(await evaluate<boolean>(disabled)).toBe(true);
    const received = poll([srv.url, "--out", join(dir, "inbox")]);
    expect(received).toMatchObject({ kind: "canvas", prompt: "根を\n強調して", ids: ["a"] });
    poll([srv.url, "--ack", received.id]);
    await until(`window.liveStatuses.some(s=>s.id===${JSON.stringify(received.id)}&&s.status==='completed')`, "送信応答より先の完了が届かない");
    await evaluate(`(()=>{const t=${form}.querySelector('textarea');const set=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;set.call(t,'次の下書き');t.dispatchEvent(new Event('input',{bubbles:true}));window.fetch=window.originalFetch;window.releaseFeedback()})()`);
    await until(`${status}==='Agent が処理を完了しました'`, "送信応答で完了の表示が受信待ちへ戻る");
    expect(await evaluate<string>(`${form}.querySelector('textarea').value`)).toBe("次の下書き");
    await evaluate(`window.fetch=async()=>{throw Error('テストの送信失敗')}`);
    await chrome.key("Enter");
    await until(`${status}==='テストの送信失敗'`, "送信の失敗を出さない");
    expect(await evaluate<string>(`${form}.querySelector('textarea').value`)).toBe("次の下書き");
    await evaluate(`window.fetch=window.originalFetch`);
    // 保存で消えた箱は、選択から外す
    writeFileSync(file, JSON.stringify({ ...input(), nodes: input().nodes.filter((n) => n.id !== "a"), edges: [] }));
    await until(`!${form}.querySelector('button[type=button]')`, "消えた箱の選択が残る");
    await evaluate(`(()=>{const t=${form}.querySelector('textarea');const set=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;set.call(t,'');t.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await send("Input.insertText", { text: "続けて" }); await chrome.key("Enter");
    await until(`${status}==='Agent の受信待ち'`, "箱が消えたあとに指示を送れない");
    const next = poll([srv.url, "--out", join(dir, "inbox")]);
    expect(next.ids).toEqual([]);
    await until(`${status}==='Agent が受信しました'`, "受信を画面に出さない");
    poll([srv.url, "--ack", next.id]);
  } finally { await chrome.close(); await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 60_000);

test.each(["flow", "mindmap"])("%s の太い接続線では矢じりを線幅より広く描く", async (layout) => {
  const edges = [{ ...input().edges[0]!, lineWidth: 12, arrowhead: true }];
  const canvas = (await compileCanvas({ ...input(), layout, edges })).canvas!;
  const svg = renderCanvasToSvg(canvas);
  expect(svg).toContain('stroke-width="12"');
  const edge = canvas.edges[0]!;
  const [prev, last] = edge.points.slice(-2);
  const available = Math.hypot(last!.x - prev!.x, last!.y - prev!.y);
  for (const width of [12, 32]) {
    edge.width = width;
    const head = renderCanvasToSvg(canvas).match(/M0 0L-([\d.]+) -([\d.]+)L-\1 \2Z/);
    expect(Number(head?.[1])).toBeCloseTo(Math.min(available, width * 2.5));
    expect(Number(head?.[2])).toBe(width);
  }
  edge.arrowhead = false;
  expect(renderCanvasToSvg(canvas)).not.toContain("M0 0L-");
});

test("折れ線の終点が重複しても矢じりの向きと長さを保つ", async () => {
  const canvas = (await compileCanvas({ ...input(), layout: "flow" })).canvas!;
  const edge = canvas.edges[0]!;
  edge.points = [{ x: 10, y: 10 }, { x: 50, y: 10 }, { x: 50, y: 18 }];
  const svg = renderCanvasToSvg(canvas);
  expect(svg).toContain("rotate(90)");
  edge.points.push({ x: 50, y: 18 }, { x: 50, y: 18 });
  expect(renderCanvasToSvg(canvas)).toBe(svg);
});

test("曲線の制御点が終点と重なっても曲線と矢じりを保つ", async () => {
  const canvas = (await compileCanvas(input())).canvas!;
  const edge = canvas.edges[0]!;
  edge.arrowhead = true;
  edge.points = [{ x: 10, y: 10 }, { x: 50, y: 10 }, { x: 50, y: 18 }, { x: 50, y: 18 }];
  const svg = renderCanvasToSvg(canvas);
  expect(svg).toContain("M10 10C50 10 50 18 50 18");
  expect(svg).toContain("translate(50 18) rotate(90)");
});

import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { pathToFileURL } from "node:url";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { compileCanvas } from "@kumu/canvas-core/compile-canvas";
import { renderCanvasToSvg } from "@kumu/slides-render/scene-svg";
import { toCanvasHtml } from "@kumu/slides-render/html";
import { imagePixels } from "@kumu/slides-render/raster";
import { renderCanvasImage } from "../src/canvas-api.ts";
import { main } from "../src/cli.ts";
import { createCanvasLive } from "../src/canvas-live.ts";
const ROOT = join(import.meta.dir, "../../.."), CHROME = process.env.KUMU_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const input = () => ({ apiVersion: "canvas/v1", kind: "canvas", name: "図", layout: "mindmap", nodes: [{ id: "a", type: "card", title: "根" }, { id: "b", type: "card", title: "枝" }], edges: [{ id: "ab", from: "a", to: "b" }] });

test("Canvas の曲線・切り出し・画像の代替・危ないリンクの除去を SVG で確認できる", async () => {
  const canvas = (await compileCanvas({ ...input(), nodes: [...input().nodes, { id: "photo", type: "image", src: "https://example.com/image.png", w: 2, h: 1 }], edges: [...input().edges, { id: "ap", from: "a", to: "photo" }] })).canvas!;
  const warnings: string[] = [], svg = renderCanvasToSvg(canvas, { warnings });
  expect(svg).toMatch(/<path d="M[^\"]+C/); expect(warnings).toContain("画像を描けない: https://example.com/image.png");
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
    await expect(main(["build", "presentation", file])).rejects.toThrow("Canvas");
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
      import { mountCanvasViewer } from ${JSON.stringify(join(ROOT, "packages/slides-render/src/canvas-viewer.ts"))};
      async function run() {
      const result = document.getElementById("result");
      const check = (ok, why) => { if (!ok) throw new Error(why); };
      try {
        const input = ${JSON.stringify(input())};
        let copied, copyDone;
        const copyReady=new Promise(resolve=>copyDone=resolve);
        Object.defineProperty(navigator,"clipboard",{configurable:true,value:{write:async items=>{copied=await items[0].getType("image/png");copyDone()}}});
        const compiled = await compileCanvas(input); check(compiled.canvas, JSON.stringify(compiled.diagnostics));
        const root = document.getElementById("root"), viewer = mountCanvasViewer(root, compiled.canvas, { webFonts: false });
        await viewer.ready;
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
          button.dispatchEvent(new PointerEvent("pointerenter"));
          check(getComputedStyle(button).backgroundColor === "rgb(237, 242, 245)", "zoom hover highlight");
          button.dispatchEvent(new PointerEvent("pointerleave"));
          check(getComputedStyle(button).backgroundColor === "rgba(0, 0, 0, 0)", "zoom hover leaves");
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
        const next = await compileCanvas({...input,nodes:[...input.nodes,{id:"c",type:"card",title:"追加"}],edges:[...input.edges,{id:"ac",from:"a",to:"c"}]});
        viewer.update(next.canvas);
        check(root.querySelector('[data-canvas-item="a"]') === a, "keyed DOM");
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
        menuButtons[1].dispatchEvent(new PointerEvent("pointerenter"));
        check(getComputedStyle(menuButtons[1]).backgroundColor === "rgb(237, 242, 245)", "menu hover highlight");
        check(getComputedStyle(menuButtons[0]).backgroundColor === "rgba(0, 0, 0, 0)", "highlight only hovered action");
        menuButtons[1].dispatchEvent(new PointerEvent("pointerleave"));
        check(getComputedStyle(menuButtons[1]).backgroundColor === "rgba(0, 0, 0, 0)", "menu hover leaves");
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
        result.textContent = "pass";
      } catch(e) {result.textContent = String(e)}
      }
      run();
    `);
    const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "iife", minify: true }); expect(build.success).toBe(true);
    const js = await build.outputs[0]!.text();
    expect(js).not.toMatch(/require\(["']node:/);
    writeFileSync(join(dir, "bundle.js"), js);
    const html = join(dir, "index.html");
    writeFileSync(html, '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'; style-src \'unsafe-inline\'; style-src-elem \'none\'; font-src data:; img-src data:"><div id="root" style="height:540px;width:960px"></div><pre id="result">pending</pre><script src="bundle.js"></script>');
    // PNG の符号化は仮想時刻の外で進むため、実時間で完了を待つ。
    const chrome = Bun.spawn([CHROME, "--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${join(dir, "profile")}`, "--remote-debugging-port=0", "about:blank"], { stdout: "ignore", stderr: "ignore" });
    let socket: WebSocket | undefined;
    try {
      const portFile = join(dir, "profile/DevToolsActivePort");
      for (let i = 0; i < 300 && !existsSync(portFile); i++) await Bun.sleep(25);
      const port = readFileSync(portFile, "utf8").split("\n")[0];
      const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as { type: string; webSocketDebuggerUrl: string }[];
      socket = new WebSocket(pages.find(p => p.type === "page")!.webSocketDebuggerUrl);
      await new Promise<void>((resolve, reject) => { socket!.onopen = () => resolve(); socket!.onerror = reject; });
      const result = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Canvas のブラウザー検証が完了しない")), 20_000);
        socket!.onmessage = event => {
          const message = JSON.parse(String(event.data));
          if (message.method === "Page.loadEventFired") socket!.send(JSON.stringify({ id: 2, method: "Runtime.evaluate", params: { expression: "new Promise(resolve=>{const t=setInterval(()=>{const r=document.getElementById('result');if(r && r.textContent!=='pending'){clearInterval(t);resolve(r.textContent)}},30)})", awaitPromise: true, returnByValue: true } }));
          if (message.id === 2) { clearTimeout(timer); resolve(message.result?.result?.value ?? JSON.stringify(message)); }
        };
        socket!.send(JSON.stringify({ id: 8, method: "Emulation.setFocusEmulationEnabled", params: { enabled: true } }));
        socket!.send(JSON.stringify({ id: 9, method: "Page.enable" }));
        socket!.send(JSON.stringify({ id: 1, method: "Page.navigate", params: { url: pathToFileURL(html).href } }));
      });
      expect(result).toBe("pass");
    } finally { socket?.close(); chrome.kill(); await chrome.exited; }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 40_000);

test("単一 HTML は Canvas と画像を埋め込み、書体は Google Fonts から読み、スクリプト終端をエスケープする", async () => {
  const canvas = (await compileCanvas({ ...input(), name: '</script><script>alert(1)</script>' })).canvas!;
  const html = toCanvasHtml(canvas);
  expect(html).toContain('"canvas":'); expect(html).toContain('\\u003c/script>');
  expect(html).not.toContain('<script>alert(1)</script>'); expect(html).toContain("Content-Security-Policy");
  expect(/<style>([^<]*)<\/style>/.exec(html)![1]).not.toContain("@font-face");
  expect(html).toContain("https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src https://fonts.gstatic.com;");
});

test.skipIf(!existsSync(CHROME))("Canvas の live は同じ画面にデータを送り、倍率・DOM・失敗前の図を保つ", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-canvas-live-update-")), file = join(dir, "canvas.json"), serverFile = join(dir, "server.ts");
  writeFileSync(file, JSON.stringify(input()));
  const browserScript = `
    (async()=>{
      const result=document.createElement('pre');result.id='test-result';document.body.append(result);
      const check=(ok,why)=>{if(!ok)throw Error(why)};
      try {
        const root=document.getElementById('kumu-root'), svg=root.querySelector('svg');
        const item=root.querySelector('[data-canvas-item="a"]'), world=item.parentElement;
        svg.dispatchEvent(new WheelEvent('wheel',{deltaY:-200,ctrlKey:true,clientX:180,clientY:180,cancelable:true}));
        const before=world.getAttribute('transform');
        const updated=new Promise(resolve=>window.addEventListener('kumu-canvas',function on(e){if(e.detail.canvas?.nodes.some(n=>n.id==='c')){window.removeEventListener('kumu-canvas',on);resolve()}}));
        await fetch('/test/change');await updated;
        check(world.getAttribute('transform')===before,'viewport');
        check(root.querySelector('[data-canvas-item="a"]')===item,'identity');
        check(item.getAnimations().length>0,'movement');
        const failed=new Promise(resolve=>window.addEventListener('kumu-canvas',function on(e){if(e.detail.error){window.removeEventListener('kumu-canvas',on);resolve()}}));
        await fetch('/test/break');await failed;
        check(root.querySelector('[data-canvas-item="c"]'),'last valid scene');
        check(document.body.textContent.includes('id'),'error overlay');
        const links=document.querySelectorAll('link[data-kumu-font]').length;
        const fontChanged=new Promise(resolve=>window.addEventListener('kumu-canvas',function on(e){if(e.detail.canvas){window.removeEventListener('kumu-canvas',on);resolve()}}));
        await fetch('/test/font');await fontChanged;
        check(document.querySelectorAll('link[data-kumu-font]').length>links,'font change loads the web fonts');
        check((await (await fetch('/test/status')).json()).visits===1,'font change keeps the page');
        result.textContent='pass';
      }catch(e){result.textContent=String(e)}
    })();`;
  writeFileSync(serverFile, `
    import {readFileSync,writeFileSync} from 'node:fs';
    import {compileCanvas} from ${JSON.stringify(join(ROOT, "packages/cli/src/canvas-api.ts"))};
    import {toCanvasHtml} from ${JSON.stringify(join(ROOT, "packages/slides-render/src/html.ts"))};
    import {servePreview} from ${JSON.stringify(join(ROOT, "packages/cli/src/serve.ts"))};
    import {canvasResources} from ${JSON.stringify(join(ROOT, "packages/core/src/canvas.ts"))};
    const file=${JSON.stringify(file)};let canvas,visits=0;
    await servePreview({file,port:0,open:false,build:async read=>{
      read.add(file);const r=await compileCanvas(file);if(!r.canvas)throw Error(r.diagnostics.map(d=>d.message).join('\\n'));
      canvas=r.canvas;return toCanvasHtml(canvas);
    },update:error=>error?{error}:{canvas,images:{}},live:{scriptUrl:'/test.js',async handle(req,res,ctx){
      if(req.url==='/')visits++;
      if(req.url==='/test/status'){res.setHeader('content-type','application/json');res.end(JSON.stringify({visits}));return true}
      if(req.url==='/test.js'){res.writeHead(200,{'content-type':'text/javascript'});res.end(${JSON.stringify(browserScript)});return true}
      if(req.url==='/test/change'||req.url==='/test/break'||req.url==='/test/font'){
        const v=JSON.parse(readFileSync(file,'utf8'));
        if(req.url==='/test/change'){v.nodes.push({id:'c',type:'card',title:'追加'});v.edges.push({id:'ac',from:'a',to:'c'})}else if(req.url==='/test/font'){v.nodes[0]={id:'a',type:'card',title:'変更後',text:'本文は通常の太さ'}}else delete v.nodes[0].id;
        writeFileSync(file,JSON.stringify(v));await ctx.rebuild();res.end('ok');return true
      }return false
    }}});
  `);
  const child = Bun.spawn([process.execPath, serverFile], { cwd: ROOT, env: process.env, stdout: "ignore", stderr: "pipe" });
  let stderr = "";
  const log = (async () => { const reader = child.stderr.getReader(); for (;;) { const { value, done } = await reader.read(); if (done) break; stderr += new TextDecoder().decode(value); } })();
  let chrome: ReturnType<typeof Bun.spawn> | undefined;
  let socket: WebSocket | undefined;
  try {
    for (let i = 0; i < 160 && !/http:\/\/127\.0\.0\.1:\d+\//.test(stderr); i++) await Bun.sleep(25);
    const url = /http:\/\/127\.0\.0\.1:\d+\//.exec(stderr)?.[0]; expect(url, stderr).toBeDefined();
    let onSnapshot: (event: { data: string }) => void = () => {}, reloads = 0;
    runInNewContext(await (await fetch(url + "reload.js")).text(), {
      EventSource: class { addEventListener(_name: string, callback: typeof onSnapshot) { onSnapshot = callback; } },
      document: { getElementById: () => null }, location: { reload: () => reloads++ },
    });
    onSnapshot({ data: JSON.stringify({ error: "初回の入力エラー" }) });
    onSnapshot({ data: JSON.stringify({ error: "再接続" }) });
    expect(reloads).toBe(0);
    onSnapshot({ data: JSON.stringify({ canvas: {} }) });
    expect(reloads).toBe(1);
    // EventSource は接続し続けるので、network idle を待つ dump-dom ではなく CDP で結果を読む。
    chrome = Bun.spawn([CHROME, "--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${join(dir, "profile")}`, "--remote-debugging-port=0", "about:blank"], { stdout: "ignore", stderr: "ignore" });
    const portFile = join(dir, "profile/DevToolsActivePort");
    for (let i = 0; i < 300 && !existsSync(portFile); i++) await Bun.sleep(25);
    const port = readFileSync(portFile, "utf8").split("\n")[0];
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as { type: string; webSocketDebuggerUrl: string }[];
    socket = new WebSocket(pages.find((p) => p.type === "page")!.webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => { socket!.onopen = () => resolve(); socket!.onerror = reject; });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Canvas live のページが開かない")), 10_000);
      socket!.onmessage = (event) => { if (JSON.parse(String(event.data)).method === "Page.loadEventFired") { clearTimeout(timer); resolve(); } };
      socket!.send(JSON.stringify({ id: 9, method: "Page.enable" }));
      socket!.send(JSON.stringify({ id: 10, method: "Page.navigate", params: { url } }));
    });
    const result = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Canvas live の画面の結果が届かない: " + stderr)), 20_000);
      const poll = () => socket!.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: "document.getElementById('test-result')?.textContent", returnByValue: true } }));
      socket!.onmessage = (event) => { const message = JSON.parse(String(event.data)); if (message.id === 1) { const value = message.result?.result?.value; if (value) { clearTimeout(timer); resolve(value); } else setTimeout(poll, 50); } };
      poll();
    });
    expect(result).toBe("pass");
    const response = await fetch(url!); expect(response.status).toBe(200); expect(await response.text()).toContain('"id":"c"');
  } finally { socket?.close(); chrome?.kill(); if (chrome) await chrome.exited; child.kill(); await child.exited; await log; rmSync(dir, { recursive: true, force: true }); }
}, 40_000);

/** kumu live canvas.json を別プロセスで起動し、出した URL を返す。 */
async function startCanvasLive(file: string, ...flags: string[]) {
  const child = Bun.spawn([process.execPath, "packages/cli/src/cli.ts", "live", file, "--port", "0", "--no-open", ...flags], { cwd: ROOT, env: process.env, stdout: "ignore", stderr: "pipe" });
  let stderr = "";
  const log = (async () => { const reader = child.stderr.getReader(); for (;;) { const { value, done } = await reader.read(); if (done) break; stderr += new TextDecoder().decode(value); } })();
  for (let i = 0; i < 400 && !/http:\/\/127\.0\.0\.1:\d+\//.test(stderr); i++) await Bun.sleep(25);
  const url = /http:\/\/127\.0\.0\.1:\d+\//.exec(stderr)?.[0];
  if (!url) { child.kill(); await child.exited; await log; throw new Error("kumu live が起動しない: " + stderr); }
  return { url, async stop() { child.kill(); await child.exited; await log; } };
}
async function canvasEvents(url: string) {
  const response = await fetch(url + "events", { signal: AbortSignal.timeout(15_000) });
  const reader = response.body!.getReader(), decoder = new TextDecoder();
  let buffer = "";
  return { close: () => reader.cancel(), async next(): Promise<{ canvas: { nodes: { id: string }[] }; canvasRevision: string; error: string }> {
    for (;;) {
      while (!buffer.includes("\n\n")) { const { value, done } = await reader.read(); if (done) throw Error("更新が届かない"); buffer += decoder.decode(value, { stream: true }); }
      const end = buffer.indexOf("\n\n"), event = buffer.slice(0, end); buffer = buffer.slice(end + 2);
      if (event.startsWith("event: canvas\n")) return JSON.parse(event.split("\n").find((line) => line.startsWith("data: "))!.slice(6));
    }
  } };
}
const poll = (args: string[]) => {
  const child = Bun.spawnSync([process.execPath, "packages/cli/src/cli.ts", "live-poll", ...args], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
  if (child.exitCode !== 0) throw new Error(child.stderr.toString());
  return JSON.parse(child.stdout.toString());
};

test("Canvas の指示は画像の描画中に原稿が変わっても、その図を組んだハッシュを保つ", async () => {
  const canvas = (await compileCanvas(input())).canvas!;
  let current = { canvas, baseHash: "sha256:before", canvasRevision: "before" }, release!: () => void, started!: () => void;
  const rendering = new Promise<void>((resolve) => { started = resolve; });
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const live = createCanvasLive({ file: "/canvas.json", current: () => current, image: async () => { started(); await pending; return new Uint8Array([1]); } });
  const ctx = { port: 0, broadcast() {}, async rebuild() {} };
  const server = createServer((req, res) => { void live.handle(req, res, ctx); });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  ctx.port = (server.address() as AddressInfo).port;
  const url = `http://127.0.0.1:${ctx.port}/api/live/feedback`;
  try {
    const sent = fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: "直して", ids: ["a"], canvasRevision: "before" }) });
    await rendering;
    current = { canvas, baseHash: "sha256:after", canvasRevision: "after" };
    release();
    expect((await sent).status).toBe(200);
    expect((await (await fetch(url)).json()).feedback.baseHash).toBe("sha256:before");
    const stale = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: "古い画面からの指示", ids: ["a"], canvasRevision: "before" }) });
    expect(stale.status).toBe(409);
    expect((await stale.json()).error).toContain("画面の更新を待って");
    current = { ...current, baseHash: "sha256:before" };
    for (const canvasRevision of ["before", undefined]) {
      const stale = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: "依存ファイルだけ変わった画面", ids: ["a"], canvasRevision }) });
      expect(stale.status).toBe(409);
    }
  } finally { release(); server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); }
});

test("Canvas の live は --no-chat でチャット欄と指示の受け付けを出さず、更新は続ける", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-canvas-live-nochat-")), file = join(dir, "canvas.json");
  writeFileSync(file, JSON.stringify(input()));
  writeFileSync(join(dir, "deck.json"), "{}");
  await expect(main(["live", join(dir, "deck.json"), "--no-chat"])).rejects.toThrow("canvas/v1）の live だけ");
  const srv = await startCanvasLive(file, "--no-chat");
  let stream: Awaited<ReturnType<typeof canvasEvents>> | undefined;
  try {
    const page = await (await fetch(srv.url)).text();
    expect(page).toContain('<script src="/reload.js">');
    expect(page).not.toContain('<script src="/live.js">');
    expect((await fetch(srv.url + "api/live/state")).headers.get("content-type")).toContain("text/html");
    stream = await canvasEvents(srv.url);
    const first = await stream.next();
    writeFileSync(file, JSON.stringify({ ...input(), nodes: [...input().nodes, { id: "c", type: "card", title: "表示専用でも追加" }], edges: [...input().edges, { id: "ac", from: "a", to: "c" }] }));
    let changed = await stream.next();
    while (changed.canvasRevision === first.canvasRevision) changed = await stream.next();
    expect(changed.error).toBe("");
    expect(changed.canvasRevision).not.toBe(first.canvasRevision);
    expect(changed.canvas.nodes.some((node) => node.id === "c")).toBe(true);
  } finally {
    try { await stream?.close(); }
    finally { await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
  }
}, 30_000);

test("Canvas の live は指示を受け付け、live-poll が画像付きで受け取り、--ack で完了にする", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-canvas-live-")), file = join(dir, "canvas.json"), out = join(dir, "inbox");
  writeFileSync(file, JSON.stringify(input()));
  await expect(main(["serve", file])).rejects.toThrow("live");
  const srv = await startCanvasLive(file);
  try {
    const page = await (await fetch(srv.url)).text();
    expect(page).toContain('<script src="/live.js">');
    // SSE・Live API の同じオリジンと、Web フォントを画像に入れる fetch の両方を許可する
    expect(page).toContain("connect-src 'self' https://fonts.gstatic.com;"); expect(/<style>([^<]*)<\/style>/.exec(page)![1]).not.toContain("@font-face");
    expect(await (await fetch(srv.url + "live.js")).text()).toContain("Agent に送信");
    const canvasRevision = JSON.parse(/id="kumu-data">([^<]*)<\/script>/.exec(page)![1]!).canvasRevision;
    expect(canvasRevision).toMatch(/^sha256:/);
    const post = (body: object, headers: Record<string, string> = {}) => fetch(srv.url + "api/live/feedback", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ canvasRevision, ...body }) });
    expect((await post({ prompt: "x", ids: [] }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await post({ prompt: " ", ids: [] })).status).toBe(400);
    const unknown = await post({ prompt: "強調して", ids: ["zz"] });
    expect(unknown.status).toBe(400); expect((await unknown.json()).error).toContain("id「zz」");
    const queued = await (await post({ prompt: "根を強調して", ids: ["a", "a"] })).json();
    expect(queued).toMatchObject({ status: "queued", ids: ["a"] });
    const received = poll([srv.url, "--out", out]);
    expect(received).toMatchObject({ type: "feedback", kind: "canvas", id: queued.id, file, prompt: "根を強調して", ids: ["a"], status: "received" });
    expect(received.baseHash).toBe("sha256:" + new Bun.CryptoHasher("sha256").update(readFileSync(file, "utf8")).digest("hex"));
    expect(readFileSync(received.imagePath).subarray(1, 4).toString()).toBe("PNG");
    expect(JSON.parse(readFileSync(received.feedbackPath, "utf8")).ids).toEqual(["a"]);
    expect(poll([srv.url, "--ack", queued.id]).status).toBe("completed");
    expect((await (await fetch(srv.url + "api/live/feedback")).json()).feedback).toBeNull();
    // 保存に失敗して図が残るときも、失敗した原稿のハッシュにすり替えない
    const baseHash = received.baseHash;
    writeFileSync(file, "{");
    expect((await post({ prompt: "表示中の図を直して", ids: ["a"] })).status).toBe(200);
    expect(poll([srv.url, "--out", out]).baseHash).toBe(baseHash);
  } finally { await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 40_000);

test("Canvas は保存失敗後の再接続でも最後の図と版を送り、次の保存でエラーを消す", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-canvas-reconnect-")), file = join(dir, "canvas.json");
  writeFileSync(file, JSON.stringify(input()));
  const srv = await startCanvasLive(file);
  const events = () => canvasEvents(srv.url);
  let stream: Awaited<ReturnType<typeof events>> | undefined;
  try {
    stream = await events();
    const first = await stream.next();
    writeFileSync(file, JSON.stringify({ ...input(), nodes: [...input().nodes, { id: "c", type: "card", title: "再接続前の追加" }], edges: [...input().edges, { id: "ac", from: "a", to: "c" }] }));
    let changed = await stream.next();
    while (changed.canvasRevision === first.canvasRevision) changed = await stream.next();
    expect(changed.canvasRevision).not.toBe(first.canvasRevision);
    await stream.close(); stream = undefined;
    writeFileSync(file, "{");
    stream = await events();
    let failed = await stream.next();
    while (!failed.error) failed = await stream.next();
    await stream.close(); stream = await events();
    const replay = await stream.next();
    expect(replay.error).toBeTruthy();
    expect(replay.canvasRevision).toBe(changed.canvasRevision);
    expect(replay.canvas.nodes.some((node) => node.id === "c")).toBe(true);
    const response = await fetch(srv.url + "api/live/feedback", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: "再接続後の指示", ids: ["c"], canvasRevision: replay.canvasRevision }) });
    expect(response.status).toBe(200);
    writeFileSync(file, JSON.stringify(input()));
    let recovered = await stream.next();
    while (recovered.error) recovered = await stream.next();
    expect(recovered.canvasRevision).toBe(first.canvasRevision);
    expect(recovered.error).toBe("");
  } finally {
    try { await stream?.close(); }
    finally { await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
  }
}, 30_000);

test.skipIf(!existsSync(CHROME))("Canvas の live は箱のクリックで対象を選び、チャット欄の指示と受信状況を画面に出す", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kumu-canvas-live-ui-")), file = join(dir, "canvas.json");
  writeFileSync(file, JSON.stringify(input()));
  const srv = await startCanvasLive(file);
  const chrome = Bun.spawn([CHROME, "--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${join(dir, "profile")}`, "--remote-debugging-port=0", "about:blank"], { stdout: "ignore", stderr: "ignore" });
  let socket: WebSocket | undefined;
  try {
    const portFile = join(dir, "profile/DevToolsActivePort");
    for (let i = 0; i < 300 && !existsSync(portFile); i++) await Bun.sleep(25);
    const port = readFileSync(portFile, "utf8").split("\n")[0];
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as { type: string; webSocketDebuggerUrl: string }[];
    socket = new WebSocket(pages.find((p) => p.type === "page")!.webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => { socket!.onopen = () => resolve(); socket!.onerror = reject; });
    let seq = 0, loaded = () => {};
    const replies = new Map<number, (m: { result?: { result?: { value?: unknown } } }) => void>();
    socket.onmessage = (event) => { const m = JSON.parse(String(event.data)); if (m.method === "Page.loadEventFired") loaded(); replies.get(m.id)?.(m); replies.delete(m.id); };
    const send = (method: string, params: object = {}) => new Promise<{ result?: { result?: { value?: unknown } } }>((resolve) => { const id = ++seq; replies.set(id, resolve); socket!.send(JSON.stringify({ id, method, params })); });
    const evaluate = async <T>(expression: string) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value as T;
    const until = async (expression: string, why: string) => { for (let i = 0; i < 200; i++) { if (await evaluate<boolean>(expression)) return; await Bun.sleep(50); } throw new Error(why); };
    await send("Page.enable");
    const load = new Promise<void>((resolve) => { loaded = resolve; });
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `window.liveEventStatuses=[];const OriginalEvents=window.EventSource;window.EventSource=class extends OriginalEvents{constructor(...args){super(...args);this.addEventListener('feedback',event=>window.liveEventStatuses.push(JSON.parse(event.data)))}}` });
    await send("Page.navigate", { url: srv.url }); await load;
    const status = `document.querySelector('form[aria-label="Agent への指示"] [role=status]').textContent`;
    const point = await evaluate<{ x: number; y: number; hit: string | undefined }>(`(()=>{const r=document.querySelector('[data-canvas-item="a"]').getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return {x,y,hit:document.elementFromPoint(x,y)?.closest('[data-canvas-item]')?.dataset.canvasItem}})()`);
    expect(point.hit).toBe("a");
    expect(await evaluate<boolean>(`!!document.querySelector('link[data-kumu-font^="Noto Sans JP"]')`)).toBe(true);
    for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: point.x, y: point.y, button: "left", clickCount: 1 });
    expect(await evaluate<string>(`document.querySelector('[data-canvas-item="a"]').style.filter`)).toContain("drop-shadow");
    expect(await evaluate<string>(`document.querySelector('form[aria-label="Agent への指示"] button[type=button]').textContent`)).toBe("a ×");
    // Shift+Enter は改行、Enter は送信
    await evaluate(`document.querySelector('form[aria-label="Agent への指示"] textarea').focus()`);
    const key = (modifiers: number) => ["keyDown", "keyUp"].reduce((p, type) => p.then(() => send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers, ...(type === "keyDown" ? { text: "\r" } : {}) })), Promise.resolve({}));
    const disabled = `document.querySelector('form[aria-label="Agent への指示"] button[type=submit]').disabled`;
    expect(await evaluate<boolean>(disabled)).toBe(true);
    await send("Input.insertText", { text: "根を" }); await key(8);
    expect(await evaluate<boolean>(disabled)).toBe(false); await send("Input.insertText", { text: "強調して" });
    expect(await evaluate<string>(`document.querySelector('form[aria-label="Agent への指示"] textarea').value`)).toBe("根を\n強調して");
    // 画像の描画待ちを再現し、待つ間に書いた次の下書きを成功応答で消さない
    await evaluate(`window.originalFetch=window.fetch;window.fetch=async(...args)=>{
      const response=await window.originalFetch(...args);
      if(args[0]==='/api/live/feedback'&&args[1]?.method==='POST')await new Promise(resolve=>window.releaseFeedback=resolve);
      return response;
    }`);
    await key(0);
    await until(`!!window.releaseFeedback`, "送信応答を待てない");
    expect(await evaluate<boolean>(disabled)).toBe(true);
    const received = poll([srv.url, "--out", join(dir, "inbox")]);
    expect(received).toMatchObject({ kind: "canvas", prompt: "根を\n強調して", ids: ["a"] });
    poll([srv.url, "--ack", received.id]);
    await until(`window.liveEventStatuses.some(s=>s.id===${JSON.stringify(received.id)}&&s.status==='completed')`, "送信応答より先の完了イベントが届かない");
    await evaluate(`const draft=document.querySelector('form[aria-label="Agent への指示"] textarea');draft.value='次の下書き';draft.dispatchEvent(new Event('input'));window.fetch=window.originalFetch;window.releaseFeedback()`);
    await until(`${status}==='Agent が処理を完了しました'`, "送信応答で完了表示が受信待ちへ戻る");
    expect(await evaluate<string>(`document.querySelector('form[aria-label="Agent への指示"] textarea').value`)).toBe("次の下書き");
    await evaluate(`window.fetch=async()=>{throw Error('テストの送信失敗')}`);
    await key(0);
    await until(`${status}==='テストの送信失敗'`, "送信失敗を表示しない");
    expect(await evaluate<string>(`document.querySelector('form[aria-label="Agent への指示"] textarea').value`)).toBe("次の下書き");
    await evaluate(`window.fetch=window.originalFetch;document.querySelector('form[aria-label="Agent への指示"] textarea').value='';document.querySelector('form[aria-label="Agent への指示"] textarea').dispatchEvent(new Event('input'))`);
    // 消える箱の DOM がアニメーション中でも、選択は新しい図の id で外す
    expect(await evaluate<boolean>(`(() => {
      const canvas=JSON.parse(document.getElementById('kumu-data').textContent).canvas;
      window.dispatchEvent(new CustomEvent('kumu-canvas',{detail:{canvasRevision:JSON.parse(document.getElementById('kumu-data').textContent).canvasRevision,canvas:{...canvas,nodes:canvas.nodes.filter(n=>n.id!=='a'),edges:[]}}}));
      return !document.querySelector('form[aria-label="Agent への指示"] button[type=button]');
    })()`)).toBe(true);
    await send("Input.insertText", { text: "続けて" }); await key(0);
    await until(`${status}==='Agent の受信待ち'`, "削除後に指示を送れない");
    const next = poll([srv.url, "--out", join(dir, "inbox")]);
    expect(next.ids).toEqual([]);
    await until(`${status}==='Agent が受信しました'`, "受信を画面に出さない");
    poll([srv.url, "--ack", next.id]);
  } finally { socket?.close(); chrome.kill(); await chrome.exited; await srv.stop(); rmSync(dir, { recursive: true, force: true }); }
}, 60_000);

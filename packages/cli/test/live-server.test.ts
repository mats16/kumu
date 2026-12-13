import { expect, test } from "bun:test";
import { chromeCommands } from "./live-server.ts";

test("Chrome が遷移を受け付けた後にレンダラーが落ちたら、読み込み完了を待たずに失敗する", async () => {
  const socket = Object.assign(new EventTarget(), { send() {} });
  const chrome = chromeCommands(socket);
  const opening = chrome.open("about:blank");
  socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ id: 1, result: {} }) }));
  socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ method: "Inspector.targetCrashed" }) }));
  await expect(opening).rejects.toThrow("レンダラーが異常終了");
  await expect(chrome.send("Runtime.evaluate")).rejects.toThrow("レンダラーが異常終了");
});

test("Chrome との接続が閉じたら実行中のコマンドを中断する", async () => {
  const socket = Object.assign(new EventTarget(), { send() {} });
  const evaluating = chromeCommands(socket).send("Runtime.evaluate");
  socket.dispatchEvent(new Event("close"));
  await expect(evaluating).rejects.toThrow("接続が閉じた");
});

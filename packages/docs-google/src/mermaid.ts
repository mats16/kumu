// mermaid の図を、手元の mermaid-cli（npx で版を固定して取ってくる）で PNG に描く。
// 図の中身が第三者に渡るので、URL から図を作るサービス（mermaid.ink など）には渡さない。
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KumuError } from "@kumu/core/errors";
import { MERMAID_SCALE } from "@kumu/docs-core/doc";
import type { Theme } from "@kumu/docs-core/theme";

export const MERMAID_CLI = "@mermaid-js/mermaid-cli@11.17.0"; // 版を固定する（版が変わると描き方が変わりうる。PNG の指紋に入れる）。手元の mmdc は版が分からないので使わない
export const MERMAID_DIR = "mermaid"; // 描いた PNG を置く doc.json のフォルダの中のフォルダ（名前が指紋）
const WHITE = "FFFFFF";

/** テーマの色と書体。base のテーマの色だけを替える。文字は本文の大きさ（sequenceDiagram は fontSize を見ないので別に書く）。 */
export function mermaidConfig(t: Theme) {
  const px = (t.styles.NORMAL_TEXT[0] * 96) / 72;
  return {
    theme: "base", themeVariables: {
      fontFamily: `${t.font}, sans-serif`, fontSize: `${Number(px.toPrecision(6))}px`, // 有効 6 桁
      primaryColor: "#" + t.panel, primaryTextColor: "#" + t.text, primaryBorderColor: "#" + t.head, lineColor: "#" + t.sub, textColor: "#" + t.text,
      secondaryColor: "#" + WHITE, tertiaryColor: "#" + WHITE,
    },
    sequence: { actorFontSize: px, messageFontSize: px, noteFontSize: px },
  };
}

/** 描画せず、キャッシュの場所だけを返す（オフライン lint）。 */
export const diagramPath = (code: string, t: Theme): string => join(MERMAID_DIR, createHash("sha1").update(JSON.stringify([code, mermaidConfig(t), MERMAID_SCALE, MERMAID_CLI]), "utf8").digest("hex").slice(0, 12) + ".png");

/** mermaid の図 code を PNG に描き、base からのパスを返す（mermaid/<指紋>.png。あれば描かない）。 */
export function mermaidPng(code: string, t: Theme, base: string): string {
  const cfg = mermaidConfig(t);
  const out = diagramPath(code, t);
  const abs = join(base, out);
  if (existsSync(abs)) return out;
  const tmp = mkdtempSync(join(tmpdir(), "kumu-docs-mermaid-"));
  try {
    const [src, conf, png] = ["in.mmd", "config.json", "out.png"].map((x) => join(tmp, x)) as [string, string, string];
    writeFileSync(src, code);
    writeFileSync(conf, JSON.stringify(cfg));
    process.stderr.write(`Rendering Mermaid diagram: ${out}\n`);
    // 初めては mermaid-cli と Chrome を取ってくるので長い（約 100 秒）。止まったままにしない
    const r = spawnSync("npx", ["-y", MERMAID_CLI, "-i", src, "-o", png, "-s", String(MERMAID_SCALE), "-b", "white", "-c", conf, "-q"], { encoding: "utf8", timeout: 900_000 });
    if (r.error && (r.error as NodeJS.ErrnoException).code === "ENOENT")
      throw new KumuError("Rendering Mermaid diagrams requires Node.js. Install Node.js so npx can fetch mermaid-cli (the first run may take several minutes), or use ![caption](image).");
    if (r.error) throw new KumuError(`Mermaid rendering timed out after 15 minutes. Check connectivity so npx can download mermaid-cli or Chrome, then rebuild:\n${code}`);
    if (r.status || !existsSync(png)) throw new KumuError(`Mermaid rendering failed. Check the diagram syntax and mermaid-cli installation:\n${code}\n${(r.stderr || r.stdout).trim().slice(-800)}`);
    mkdirSync(join(base, MERMAID_DIR), { recursive: true });
    copyFileSync(png, abs + ".tmp"); // 同じフォルダで置き換える（途中で止まっても、壊れた PNG を描いたものとして残さない）
    renameSync(abs + ".tmp", abs);
    return out;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

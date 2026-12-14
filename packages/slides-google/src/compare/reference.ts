import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { KumuError } from "@kumu/core/errors";
import type { Presentation } from "../presentation/decode.ts";

export type Reference = {
  /** Google の画像（PNG か WebP）。page は 1 から */
  images: { page: number; data: Uint8Array }[];
  /** Google の presentations.get（pageSize と slides）。なければ形を比べない */
  presentation?: Presentation;
};

export const padPage = (n: number, total: number) => String(n).padStart(String(Math.max(total, 10)).length, "0");

/** 保存した Google の画像（p-NN.png・p-NN.webp。thumbnails --out の形）と、あれば presentation.json を読む。Google を呼ばない */
export function readReference(dir: string, pages?: number[]): Reference {
  const files = new Map<number, string>();
  for (const f of readdirSync(dir)) {
    const m = /^p-(\d+)\.(png|webp)$/.exec(f);
    if (m && (!pages || pages.includes(Number(m[1])))) {
      const page = Number(m[1]);
      if (!files.has(page) || m[2] === "png") files.set(page, f);
    }
  }
  const missing = pages?.filter((page) => !files.has(page)) ?? [];
  if (missing.length) throw new KumuError(`Missing Google image for page ${missing.join(", ")} in ${dir}`);
  const images = [...files].sort(([a], [b]) => a - b).map(([page, f]) => ({ page, data: new Uint8Array(readFileSync(join(dir, f))) }));
  if (!images.length) throw new KumuError(`No Google images (p-NN.png or p-NN.webp) found in ${dir}`);
  const f = join(dir, "presentation.json");
  return { images, presentation: existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : undefined };
}

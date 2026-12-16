import { lstatSync, readFileSync } from "node:fs";
import { inputFile, type VirtualFS } from "@kumu/core/fs";
import { frontmatter } from "@kumu/docs-core/frontmatter";
import { parseJson } from "@kumu/core/json";
import { writeFileAtomic } from "@kumu/core/home";
import { ConflictError, formatJsonLike, sha256 } from "../../source-file.ts";
import { liveError } from "./app.ts";

export function metadata(file: string, fs?: VirtualFS) {
  if (/\.html$/i.test(file)) return;
  const raw = inputFile(file, () => fs ? fs.readText(file) : readFileSync(file, "utf8"));
  const data = /\.md$/i.test(file) ? frontmatter(raw, file).data : inputFile(file, () => parseJson(raw)) as Record<string, unknown>;
  // 単独で開いたスライドのページや要素に name や description は書けない。
  if (data?.kind !== "deck" && data?.kind !== "canvas" && data?.kind !== "document") return;
  const { name, description } = data;
  return { name: String(name ?? ""), description: String(description ?? ""), hash: sha256(raw) };
}

export function saveMetadata(file: string, body: Record<string, unknown>): void {
  const { name, description, hash } = body;
  if (typeof name !== "string" || typeof description !== "string")
    throw liveError("Enter a name and use plain text for the description.", "名前を入力し、説明は文字列で指定してください");
  if (Object.keys(body).some((key) => !["name", "description", "hash"].includes(key)))
    throw liveError("Only the name and description can be edited.", "変更できるのは名前と説明だけです");
  if (!lstatSync(file).isFile()) throw liveError("Open the original file to edit it.", "編集するにはリンク先のファイルを開いてください");
  const raw = readFileSync(file, "utf8");
  const conflict = () => liveError("The file changed. Reopen the dialog to try again.", "ファイルが変更されました。画面を閉じて編集し直してください", ConflictError);
  if (hash !== sha256(raw)) throw conflict();
  const md = /\.md$/i.test(file) ? frontmatter(raw, file) : undefined;
  const data = md?.data ?? JSON.parse(raw);
  if (!name.trim() && name !== data.name)
    throw liveError("Enter a name.", "名前を入力してください");
  if (name === data.name && description === (data.description ?? "")) return;
  data.name = name;
  if (description || data.description !== undefined) data.description = description;
  const updated = md ? md.update({ name, ...(data.description !== undefined ? { description } : {}) }) : formatJsonLike(data, raw);
  writeFileAtomic(file, updated, () => {
    if (!lstatSync(file, { throwIfNoEntry: false })?.isFile() || readFileSync(file, "utf8") !== raw) throw conflict();
  });
}

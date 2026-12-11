import { expect, test } from "bun:test";
import { refsSearch } from "../src/refs-search.ts";
import type { Reference } from "../src/references.ts";

test("検索は別の台帳の相対パス・場所のメモをまとめず、URL は同じ文書としてまとめる", () => {
  const search = (location: string | undefined) => refsSearch({ query: "古い資料", ledgers: [
    { file: "alpha/references.json", scope: { references: { S1: { title: "古い資料", location, checkedAt: "2026-10-01" } } } },
    { file: "beta/references.json", scope: { references: { S2: { title: "新しい資料", location, checkedAt: "2026-12-01" } } } },
  ] });
  for (const location of ["report.pdf", "../report.pdf", "社内ヒアリング", "Interview: weekly sync", "Interview:weekly-sync", "Meeting:2026-12-11", "C:\\reports\\report.pdf", "mailto:owner@example.com", undefined]) {
    const result = search(location);
    expect(result).toContain("- 古い資料");
    expect(result).toContain("alpha/references.json#S1");
    expect(result).not.toContain("beta/references.json#S2");
  }
  for (const location of ["https://example.com/report", "dahlia://meetings/mtg_01", "file:///reports/report.pdf"]) {
    const result = search(location);
    expect(result).toContain("- 新しい資料");
    expect(result).toContain("alpha/references.json#S1");
    expect(result).toContain("beta/references.json#S2");
  }
});

test("同じ台帳の場所のメモはまとめ、場所のない別 ID はまとめない", () => {
  const references: Record<string, Reference> = {
    S1: { title: "資料 1", location: "定例のメモ" }, S2: { title: "資料 2", location: "定例のメモ" },
    S3: { title: "資料 3" }, S4: { title: "資料 4" },
  };
  const result = refsSearch({ query: "資料", ledgers: [{ file: "references.json", scope: { references } }] });
  expect(result).toContain("出典 3 件");
  expect(result).toContain("references.json#S1・references.json#S2");
});

test("ファイル以外の URL はローカルファイルの候補にせず、同じ URL としてまとめる", () => {
  for (const location of ["https://example.com/report", "dahlia://meetings/mtg_01"]) {
    const result = refsSearch({ query: "資料", localFile: () => { throw new Error("URL をファイルとして調べた"); }, ledgers: [
      { file: "alpha/references.json", scope: { references: { A: { title: "資料", location } } } },
      { file: "beta/references.json", scope: { references: { B: { title: "資料", location: `${location}#summary` } } } },
    ] });
    expect(result).toContain("出典 1 件");
    expect(result).toContain("alpha/references.json#A・beta/references.json#B");
  }
});

test("localFile が同じファイルを返す出典は、台帳をまたいで 1 行にまとめる", () => {
  const localFile = (location: string) => (location === "data.csv" || location === "/ws/data.csv" ? "/ws/data.csv" : undefined);
  const result = refsSearch({ query: "調査", localFile, ledgers: [
    { file: "alpha/references.json", scope: { references: { S1: { title: "調査の CSV", location: "/ws/data.csv", checkedAt: "2026-11-01" }, S2: { title: "調査のメモ", location: "memo.txt" } } } },
    { file: "beta/references.json", scope: { references: { S3: { title: "調査の CSV", location: "data.csv", checkedAt: "2026-12-01" }, S4: { title: "調査のメモ", location: "memo.txt" } } } },
  ] });
  expect(result).toContain("出典 3 件");
  expect(result).toContain("in: beta/references.json#S3（2026-12-01）・alpha/references.json#S1（2026-11-01）");
});

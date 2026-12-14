import { expect, test } from "bun:test";
import { refsSearchMarkdown } from "../src/refs-markdown.ts";
import { matchingReferences } from "../src/refs-search.ts";
import type { Reference } from "../src/references.ts";

test("検索は別の台帳の相対パス・場所のメモをまとめず、URL は同じ文書としてまとめる", () => {
  const search = (location: string | undefined) => refsSearchMarkdown("古い資料", matchingReferences([
    { file: "alpha/refs.json", matches: new Set(["sources/S1"]), scope: { sources: { S1: { title: "古い資料", location, checkedAt: "2026-10-01" } } } },
    { file: "beta/refs.json", matches: new Set<string>([]), scope: { sources: { S2: { title: "新しい資料", location, checkedAt: "2026-12-01" } } } },
  ]));
  for (const location of ["report.pdf", "../report.pdf", "社内ヒアリング", "Interview: weekly sync", "Interview:weekly-sync", "Meeting:2026-12-11", "C:\\reports\\report.pdf", "mailto:owner@example.com", undefined]) {
    const result = search(location);
    expect(result).toContain("- 古い資料");
    expect(result).toContain("alpha/refs.json#S1");
    expect(result).not.toContain("beta/refs.json#S2");
  }
  for (const location of ["https://example.com/report", "dahlia://meetings/mtg_01", "file:///reports/report.pdf"]) {
    const result = search(location);
    expect(result).toContain("- 新しい資料");
    expect(result).toContain("alpha/refs.json#S1");
    expect(result).toContain("beta/refs.json#S2");
  }
});

test("同じ台帳の場所のメモはまとめ、場所のない別 ID はまとめない", () => {
  const sources: Record<string, Reference> = {
    S1: { title: "資料 1", location: "定例のメモ" }, S2: { title: "資料 2", location: "定例のメモ" },
    S3: { title: "資料 3" }, S4: { title: "資料 4" },
  };
  const result = refsSearchMarkdown("資料", matchingReferences([{ file: "refs.json", matches: new Set(["sources/S1", "sources/S2", "sources/S3", "sources/S4"]), scope: { sources } }]));
  expect(result).toContain("sources: 3");
  expect(result).toContain("refs.json#S1, refs.json#S2");
});

test("ファイル以外の URL はローカルファイルの候補にせず、同じ URL としてまとめる", () => {
  for (const location of ["https://example.com/report", "dahlia://meetings/mtg_01"]) {
    const result = refsSearchMarkdown("資料", matchingReferences([
      { file: "alpha/refs.json", matches: new Set(["sources/A"]), scope: { sources: { A: { title: "資料", location } } } },
      { file: "beta/refs.json", matches: new Set(["sources/B"]), scope: { sources: { B: { title: "資料", location: `${location}#summary` } } } },
    ], () => { throw new Error("URL をファイルとして調べた"); }));
    expect(result).toContain("sources: 1");
    expect(result).toContain("alpha/refs.json#A, beta/refs.json#B");
  }
});

test("localFile が同じファイルを返す出典は、台帳をまたいで 1 行にまとめる", () => {
  const localFile = (location: string) => (location === "data.csv" || location === "/ws/data.csv" ? "/ws/data.csv" : undefined);
  const result = refsSearchMarkdown("調査", matchingReferences([
    { file: "alpha/refs.json", matches: new Set(["sources/S1", "sources/S2"]), scope: { sources: { S1: { title: "調査の CSV", location: "/ws/data.csv", checkedAt: "2026-11-01" }, S2: { title: "調査のメモ", location: "memo.txt" } } } },
    { file: "beta/refs.json", matches: new Set(["sources/S3", "sources/S4"]), scope: { sources: { S3: { title: "調査の CSV", location: "data.csv", checkedAt: "2026-12-01" }, S4: { title: "調査のメモ", location: "memo.txt" } } } },
  ], localFile));
  expect(result).toContain("sources: 3");
  expect(result).toContain("in: beta/refs.json#S3 \\(2026-12-01\\), alpha/refs.json#S1 \\(2026-11-01\\)");
});

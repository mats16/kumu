// npm の許諾のファイルでは拾えない同梱物の許諾を、版を固定した構成から組み直す（docs/licenses.md）。
// bun tools/gen_notices.ts [作業フォルダ]。@resvg/resvg-wasm・lindera-wasm・@jsquash/webp・Bun のどれかを上げたら回し、差分を読んでから入れる。
// ネットワーク（GitHub・crates のプロキシ）と cargo が要る。GITHUB_TOKEN があれば API の上限が上がる。
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { spdxAnd as and } from "./licenses.ts";
import { NOT_SHIPPED, NoticeBook, noticeReferences, sourceNotices } from "./source_notices.ts";

const root = join(import.meta.dir, ".."), out = join(root, "tools/licenses");
const work = process.argv[2] ?? join(root, "tmp/notices");
mkdirSync(work, { recursive: true });
const BUN = readFileSync(join(root, ".bun-version"), "utf8").trim();
const repoUrl = JSON.parse(readFileSync(join(root, "packages/cli/package.json"), "utf8")).repository.url.replace(/^git\+|\.git$/g, "");
// resvg-js の v2.6.2 のタグには Cargo.lock がない。版を固定した lock は、タグの時刻より前に出た版で解き、wasm に残るクレートのパスと突き合わせて作った
const RESVG = { version: "2.6.2", tag: "v2.6.2", released: "2024-03-26T13:32:20Z", lock: join(out, "resvg-wasm-2.6.2.Cargo.lock") };
// jSquash の webp の codec/Makefile と tools/build-cpp.sh の既定値（@jsquash/webp 1.5.0 の時点）
const LINDERA = "7.4.0";
const WEBP = { version: "1.5.0", libwebp: "d2e245ea9e959a5a79e1db0ed2085206947e98f2", emsdk: "2.0.34" };
for (const [name, version] of [["@resvg/resvg-wasm", RESVG.version], ["@jsquash/webp", WEBP.version], ["lindera-wasm", LINDERA]]) {
  const actual = JSON.parse(readFileSync(join(root, "node_modules", name!, "package.json"), "utf8")).version;
  if (actual !== version) throw new Error(`${name} ${actual} に合わせて gen_notices.ts の固定情報と lock を点検する（現在 ${version}）`);
}
const TARGETS = { "darwin-arm64": "aarch64-apple-darwin", "linux-x64": "x86_64-unknown-linux-gnu", "linux-arm64": "aarch64-unknown-linux-gnu" } as const;
type Target = keyof typeof TARGETS;
const LINUX: Target[] = ["linux-x64", "linux-arm64"];

const headers: Record<string, string> = { "User-Agent": "kumu-notices" };
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
async function get(url: string): Promise<string> {
  const cache = join(work, "http", createHash("sha256").update(url).digest("hex"));
  if (existsSync(cache)) return readFileSync(cache, "utf8");
  const r = await fetch(url, { headers: url.startsWith("https://api.github.com/") ? headers : { "User-Agent": headers["User-Agent"]! } });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const text = await r.text();
  mkdirSync(dirname(cache), { recursive: true });
  writeFileSync(cache, text);
  return text;
}
const api = async (path: string) => JSON.parse(await get(`https://api.github.com/${path}`));
const raw = (repo: string, ref: string, path: string) => get(`https://raw.githubusercontent.com/${repo}/${ref}/${path}`);
// タグのオブジェクトを指す SHA も、raw で読める commit の SHA にする
async function commitOf(repo: string, ref: string): Promise<string> {
  try {
    return (await api(`repos/${repo}/commits/${ref}`)).sha;
  } catch (e) {
    if (!/^[0-9a-f]{40}$/.test(ref)) throw e;
    return (await api(`repos/${repo}/git/tags/${ref}`)).object.sha;
  }
}
const LICENSE_FILE = /^(licen[cs]e|copying|notice|copyright)([._-]|$)/i;
async function topLicenses(repo: string, ref: string, recursive = false): Promise<{ path: string; text: string }[]> {
  const sha = await commitOf(repo, ref);
  const tree = await api(`repos/${repo}/git/trees/${sha}${recursive ? "?recursive=1" : ""}`);
  if (tree.truncated) throw new Error(`${repo}@${sha} のファイル一覧が途中で切れている`);
  const paths = tree.tree.filter((t: { type: string; path: string }) => t.type === "blob" && LICENSE_FILE.test(t.path.split("/").pop()!)).map((t: { path: string }) => t.path);
  return Promise.all(paths.sort().map(async (path: string) => ({ path, text: await raw(repo, sha, path) })));
}

function sh(cmd: string[], cwd: string): string {
  // 両方のリポジトリの rust-toolchain は手元にない nightly を指す。依存を解くだけなので stable で足りる
  const r = Bun.spawnSync(cmd, { cwd, env: { ...process.env, RUSTUP_TOOLCHAIN: "stable" }, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`${cmd.join(" ")}\n${r.stderr.toString()}`);
  return r.stdout.toString();
}
function clone(repo: string, ref: string, dir: string): string {
  const at = join(work, dir);
  if (!existsSync(at)) sh(["git", "clone", "-q", "--depth", "1", "--branch", ref, `https://github.com/${repo}`, at], work);
  return at;
}
// 部品のソースを commit で取り（paths があればその下だけ）、配布物に入りうるファイルの表示の塊を返す
function scan(repo: string, ref: string, paths: string[] = ["/*"]): string[] {
  const at = join(work, "src", `${repo.replace("/", "_")}-${ref.slice(0, 12)}`);
  if (!existsSync(join(at, ".done"))) {
    mkdirSync(at, { recursive: true });
    sh(["git", "init", "-q"], at);
    sh(["git", "fetch", "-q", "--depth", "1", "--filter=blob:none", `https://github.com/${repo}`, ref], at);
    sh(["git", "sparse-checkout", "set", "--no-cone", ...paths], at);
    sh(["git", "checkout", "-q", "FETCH_HEAD"], at);
    writeFileSync(join(at, ".done"), "");
  }
  return sourceNotices(at, tracked(at));
}
const tracked = (dir: string) => sh(["git", "ls-files", "-z"], dir).split("\0").filter((f) => f && !NOT_SHIPPED.test(f) && existsSync(join(dir, f)) && statSync(join(dir, f)).isFile());
const shipped = (dir: string) => readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => !NOT_SHIPPED.test(f) && !/(^|\/)(node_modules|\.git)(\/|$)/.test(f) && statSync(join(dir, f)).isFile());

// cargo の古い書き方（MIT/Apache-2.0）を SPDX の式にする
const spdx = (l: string) => l.replace(/\s*\/\s*/g, " OR ");

const MIT = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

// --- Rust のクレート ---
type Crate = { name: string; version: string; license: string; repository?: string; dir: string; source: string | null };
type Notice = { title: string; texts: string[] };
let book = new NoticeBook("");
async function crateNotices(dir: string, pkg: string, targets: Record<string, string>) {
  const meta = JSON.parse(sh(["cargo", "metadata", "--format-version", "1", "--locked"], dir));
  const members = new Set<string>(meta.workspace_members);
  const byKey = new Map<string, Crate>();
  for (const p of meta.packages) {
    if (members.has(p.id)) continue; // ワークスペースの中は、上の許諾（Bun なら MIT、resvg-js なら MPL-2.0）に入る
    byKey.set(`${p.name} v${p.version}`, { name: p.name, version: p.version, license: spdx(p.license ?? ""), repository: p.repository, dir: dirname(p.manifest_path), source: p.source });
  }
  const used = new Map<Crate, Set<string>>();
  for (const [name, triple] of Object.entries(targets)) {
    const tree = sh(["cargo", "tree", "--locked", "-p", pkg, "--target", triple, "-e", "normal,no-proc-macro", "--prefix", "none", "--format", "{p}"], dir);
    for (const line of tree.split("\n")) {
      const m = line.match(/^(\S+) (v\S+)/);
      const c = m && byKey.get(`${m[1]} ${m[2]}`);
      if (!c) continue;
      if (!used.has(c)) used.set(c, new Set());
      used.get(c)!.add(name);
    }
  }
  const notices: Notice[] = [];
  const crates = [...used.keys()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version, undefined, { numeric: true }));
  for (const c of crates) {
    // REUSE の形（LICENSES/ に SPDX の ID ごとの原文）のものもある
    const reuse = join(c.dir, "LICENSES");
    let files = [
      ...readdirSync(c.dir).filter((f) => LICENSE_FILE.test(f) && !statSync(join(c.dir, f)).isDirectory()).map((f) => join(c.dir, f)),
      ...(existsSync(reuse) ? readdirSync(reuse).map((f) => join(reuse, f)) : []),
    ].sort().map((f) => readFileSync(f, "utf8"));
    let note = "";
    if (!files.length && c.name === "kanaria" && c.version === "0.2.0" && c.license === "MIT") {
      files = [MIT];
      note = " (author osamu, MIT text supplied from the crate manifest's license declaration)";
    }
    if (!files.length) {
      const gh = c.repository?.match(/github\.com\/([^/]+\/[^/.#?]+)/)?.[1];
      if (!gh) throw new Error(`${c.name} ${c.version} に許諾のファイルがなく、GitHub のリポジトリも分からない`);
      const branch = (await api(`repos/${gh}`)).default_branch;
      files = (await topLicenses(gh, branch)).map((f) => f.text);
      note = ` (crate has no license file, retrieved from https://github.com/${gh} on ${branch})`;
      if (!files.length && /^[\w.-]+$/.test(c.license)) {
        // リポジトリにも原文がなく、Cargo.toml が許諾を 1 つだけ言うもの。SPDX の本文で補う。著作権者は推測して追加しない
        const text = c.license === "MIT" ? MIT : await get(`https://raw.githubusercontent.com/spdx/license-list-data/main/text/${c.license}.txt`);
        files = [text];
        note = ` (no text in the crate or repository, supplied from Cargo.toml license = "${c.license}")`;
      }
      if (!files.length) throw new Error(`${c.name} ${c.version} の許諾の原文が見つからない`);
    }
    const where = Object.keys(targets).length > 1 && used.get(c)!.size < Object.keys(targets).length ? `, ${[...used.get(c)!].join(", ")} only` : "";
    // 許諾のファイルに加え、crate のソースの各ファイルの著作権の表示も残す
    notices.push({ title: `${c.name} ${c.version} (${c.license}${where})${note}`, texts: [...files, ...sourceNotices(c.dir, shipped(c.dir))] });
  }
  const expr = (t: string) => and(...crates.filter((c) => used.get(c)!.has(t)).map((c) => c.license));
  return { crates, notices, expr };
}
const section = (level: string, ns: Notice[]) => book.entries(level, ns);

async function rustStd(commit: string): Promise<Notice[]> {
  return [{ title: `rust-lang/rust@${commit.slice(0, 10)}`, texts: await Promise.all(["COPYRIGHT", "LICENSE-MIT", "LICENSE-APACHE"].map((f) => raw("rust-lang/rust", commit, f))) }];
}

function verifyWasmCrates(wasm: string, crates: Crate[]) {
  const have = new Set(crates.map((c) => `${c.name}-${c.version}`));
  const seen = [...new Set([...wasm.matchAll(/index\.crates\.io-[0-9a-f]+\/([A-Za-z0-9_.-]+?-\d+\.\d+\.\d+)\//g)].map((m) => m[1]!))];
  const off = seen.filter((s) => !have.has(s));
  if (off.length) throw new Error(`wasm にあって lock にないクレート: ${off.join(", ")}`);
}

// --- lindera-wasm ---
async function lindera(): Promise<string> {
  book = new NoticeBook("L");
  const wasm = readFileSync(join(root, "node_modules/lindera-wasm/lindera_wasm_bg.wasm")).toString("latin1");
  const rust = wasm.match(/\/rustc\/([0-9a-f]{40})\/library\//)?.[1];
  if (!rust) throw new Error("lindera-wasm の Rust の版を特定できない");
  const dir = clone("lindera/lindera", `v${LINDERA}`, `lindera-v${LINDERA}`);
  const r = await crateNotices(dir, "lindera-wasm", { wasm: "wasm32-unknown-unknown" });
  verifyWasmCrates(wasm, r.crates);
  return [
    `SPDX-License-Expression: ${and("MIT", r.expr("wasm"), "MIT OR Apache-2.0")}`,
    "",
    "## Rust crates in lindera-wasm",
    "",
    `Runtime dependencies from https://github.com/lindera/lindera/tree/v${LINDERA} (Cargo.lock, wasm32-unknown-unknown, default features). The Lindera workspace is covered by the npm package's MIT notice.`,
    "",
    section("###", r.notices),
    "## Rust standard library (MIT OR Apache-2.0)",
    "",
    section("###", await rustStd(rust)),
    "## License texts for lindera-wasm",
    "",
    book.appendix("###"),
  ].join("\n").replace(/[ \t\r]+$/gm, "");
}

// --- @resvg/resvg-wasm ---
async function resvg(): Promise<string> {
  book = new NoticeBook("R");
  const wasm = readFileSync(join(root, "node_modules/@resvg/resvg-wasm/index_bg.wasm")).toString("latin1");
  const rustc = wasm.match(/rustc.(\d+\.\d+\.\d+-nightly) \(([0-9a-f]+) (\d{4}-\d\d-\d\d)\)/)!;
  const dir = clone("yisibl/resvg-js", RESVG.tag, "resvg-js");
  // タグの Cargo.toml は woff2 をブランチで指している。wasm に残るパス（git/checkouts/woff2-rs-…/88cce4c）の commit に固定する
  const toml = readFileSync(join(dir, "Cargo.toml"), "utf8").replace(/woff2 = \{ git="https:\/\/github.com\/yisibl\/woff2-rs", branch="[^"]+" \}/, 'woff2 = { git="https://github.com/yisibl/woff2-rs", rev="88cce4c" }');
  writeFileSync(join(dir, "Cargo.toml"), toml);
  writeFileSync(join(dir, "Cargo.lock"), readFileSync(RESVG.lock));
  const r = await crateNotices(dir, "resvg-js", { wasm: "wasm32-unknown-unknown" });
  // 組み直した lock が、配っている wasm の中身と合うかを、wasm に残るクレートのパスで確かめる
  verifyWasmCrates(wasm, r.crates);
  const git = r.crates.filter((c) => c.source?.startsWith("git+")).map((c) => c.source!.replace(/^git\+/, "").replace(/\?rev=[^#]+/, ""));
  const gitRefs = [...new Set(git)].map((g) => { const [url, sha] = g.split("#"); return { repo: url!.replace("https://github.com/", ""), sha: sha! }; });
  const fullGit = await Promise.all(gitRefs.map(async (g) => ({ ...g, sha: await commitOf(g.repo, g.sha) })));
  const mpl = r.crates.filter((c) => /MPL/.test(c.license)).map((c) => `${c.name} ${c.version}`);
  const std = await rustStd(await commitOf("rust-lang/rust", rustc[2]!));
  const head = readFileSync(join(out, "resvg-wasm-2.6.2.txt"), "utf8").split("\n## ")[0]!.replace(/^SPDX-License-Expression.*\n\n?/gm, "");
  sources.push({ file: `resvg-js-${RESVG.tag}.tar.gz`, repo: "yisibl/resvg-js", ref: RESVG.tag }, ...fullGit.map((g) => ({ file: `${g.repo.split("/")[1]}-${g.sha.slice(0, 10)}.tar.gz`, repo: g.repo, ref: g.sha })), { file: "resvg-wasm-2.6.2.Cargo.lock", path: "tools/licenses/resvg-wasm-2.6.2.Cargo.lock" });
  return [
    `SPDX-License-Expression: ${and("MPL-2.0", r.expr("wasm"), "MIT OR Apache-2.0")}`,
    "",
    head.trim(),
    "",
    "## Rust crates in the WebAssembly module",
    "",
    `index_bg.wasm was built from resvg-js ${RESVG.tag} for wasm32-unknown-unknown using Rust ${rustc[1]} (${rustc[2]}, ${rustc[3]}).`,
    `The tag has no Cargo.lock. We resolved dependencies released before ${RESVG.released} in this lockfile (${repoUrl}/blob/main/tools/licenses/resvg-wasm-2.6.2.Cargo.lock).`,
    "The list comes from `cargo tree -p resvg-js --target wasm32-unknown-unknown -e normal,no-proc-macro`. All crate paths and versions found in the module match this lockfile.",
    `We use the MPL-2.0 components (resvg-js, ${mpl.join(", ")}) unchanged. Sources are available at ${fullGit.map((g) => `https://github.com/${g.repo}/tree/${g.sha}`).join(", ")} and https://github.com/yisibl/resvg-js/tree/${RESVG.tag}. An archive is available at ${repoUrl}/releases/tag/${release}.`,
    "",
    section("###", r.notices),
    "## Rust standard library (MIT OR Apache-2.0)",
    "",
    section("###", std),
    "## License texts",
    "",
    "The [R] references above point to these texts. Identical blocks appear once.",
    "",
    book.appendix("###"),
  ].join("\n");
}

// --- @jsquash/webp ---
async function webp(): Promise<string> {
  const em = "emscripten-core/emscripten", tag = WEBP.emsdk;
  const files = ["LICENSE", "system/lib/libc/musl/COPYRIGHT", "system/lib/libcxx/LICENSE.TXT", "system/lib/libcxxabi/LICENSE.TXT", "system/lib/compiler-rt/LICENSE.TXT"];
  book = new NoticeBook("W");
  const texts: Notice[] = [
    { title: `Emscripten ${tag} runtime (system/lib)`, texts: [...await Promise.all(files.map((f) => raw(em, tag, f))), ...scan(em, tag, ["/LICENSE", "/system/lib/"])] },
    { title: `libwebp ${WEBP.libwebp}`, texts: scan("webmproject/libwebp", WEBP.libwebp) },
  ];
  return [
    `SPDX-License-Expression: ${and("Apache-2.0", "BSD-3-Clause", "MIT OR NCSA", "MIT", "Apache-2.0 WITH LLVM-exception")}`,
    "",
    `## C and C++ components in WebAssembly`,
    "",
    `The WebAssembly modules in codec/ were built from libwebp (https://github.com/webmproject/libwebp/tree/${WEBP.libwebp}, BSD-3-Clause, see LICENSE.codec.md above) with Emscripten ${tag}.`,
    "The WebAssembly and JavaScript bundles include Emscripten runtime components (JavaScript glue and embind, musl libc, libc++, libc++abi and compiler-rt).",
    "",
    section("###", texts),
    "## License texts",
    "",
    "The [W] references above point to these texts.",
    "",
    book.appendix("###"),
  ].join("\n");
}

// --- Bun ---
// C・C++ の依存（scripts/build/deps）の式。Bun を上げて表にない依存が増えたら、許諾を読んで足す
const C_SPDX: Record<string, string> = {
  boringssl: "Apache-2.0", brotli: "MIT", cares: "MIT", hdrhistogram: "BSD-2-Clause OR CC0-1.0", highway: "Apache-2.0 OR BSD-3-Clause",
  libarchive: "BSD-2-Clause AND BSD-3-Clause AND (CC0-1.0 OR OpenSSL OR Apache-2.0)", libdeflate: "MIT", "libjpeg-turbo": "BSD-3-Clause AND IJG AND Zlib",
  libspng: "BSD-2-Clause", libwebp: "BSD-3-Clause", lshpack: "MIT AND BSD-2-Clause", lsqpack: "MIT", lsquic: "MIT AND BSD-3-Clause", mimalloc: "MIT",
  picohttpparser: "MIT OR Artistic-1.0-Perl OR GPL-1.0-or-later", tinycc: "LGPL-2.1-or-later", zlib: "Zlib", zstd: "BSD-3-Clause OR GPL-2.0-only",
};
// 原文が最上位の LICENSE だけにないもの
const C_EXTRA: Record<string, string[]> = { "libjpeg-turbo": ["README.ijg"] };
// Rust に置き換わったもの・ビルドの時だけのもの・別に扱うもの
const C_SKIP = new Set(["index", "lolhtml", "rust-argon2", "webkit", "sqlite", "nodejs-headers", "libuv"]);
const WEBKIT_FILES = ["Source/JavaScriptCore/COPYING.LIB", "Source/WebCore/LICENSE-APPLE", "Source/WebCore/LICENSE-LGPL-2", "Source/WebCore/LICENSE-LGPL-2.1", "Source/WTF/LICENSE-LLVM.txt", "Source/WTF/LICENSE-dragonbox.txt", "Source/WTF/LICENSE-libc++.txt", "Source/WTF/LICENSE-simde.txt", "Source/WTF/wtf/simdutf/LICENSE-simdutf.txt"];
const WEBKIT_SPDX = "LGPL-2.0-or-later AND LGPL-2.1-or-later AND BSD-2-Clause AND BSD-3-Clause AND (Apache-2.0 WITH LLVM-exception) AND (Apache-2.0 WITH LLVM-exception OR BSL-1.0) AND MIT AND (Apache-2.0 OR MIT)";
// Bun の LICENSE.md の表にある、Bun に移植したコード・polyfill・uSockets など
const BUN_SPDX = "MIT AND Apache-2.0 AND BSD-2-Clause AND BSD-3-Clause AND ISC AND (Apache-2.0 WITH LLVM-exception)";
const ICU_SPDX = "Unicode-3.0 AND ICU AND BSD-3-Clause AND NAIST-2003";
// deps/*.ts にはない、Linux GNU の CI sysroot が持ち込む静的ランタイム。
const GCC = {
  version: "13.1.0", commit: "cc035c5d8672f87dc8c2756d9f8367903aa72d93", package: "13.1.0-8ubuntu1~20.04.2",
  archives: ["a2b3b6e10b175bbaaefeb3e9e703ca26a97ed6c1f19ca842d3e0b0c8f941e65b", "be19db90d94c52c6061280bbadcaad9b09db1e9f2e77a12f8c18c5425d2eb056"],
};
const GCC_SPDX = "GPL-3.0-or-later WITH GCC-exception-3.1";

// 移植元の著作権表示は Bun のソースに残らないものもある。上流が列挙する全参照を、Bun のタグ以前の commit に固定して保存する。
async function bunPortNotices(markdown: string, native: Map<string, { commit: string }>): Promise<Notice[]> {
  const file = join(out, `bun-${BUN}-ports.json`);
  type Pin = { reference: string; repo?: string; commit?: string; npm?: { name: string; version: string } };
  const pins: Pin[] = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
  const until = (await api(`repos/oven-sh/bun/commits/bun-v${BUN}`)).commit.committer.date;
  const registry = sh(["npm", "config", "get", "registry"], root).trim().replace(/\/$/, "");
  const notices: Notice[] = [];
  for (const reference of noticeReferences(markdown)) {
    let pin = pins.find((p) => p.reference === reference);
    if (reference.startsWith("https://npmjs.com/package/")) {
      if (!pin?.npm) {
        const name = reference.slice("https://npmjs.com/package/".length);
        const metadata = JSON.parse(await get(`${registry}/${name}`));
        const version = Object.keys(metadata.versions).filter((v) => metadata.time?.[v] && metadata.time[v] <= until)
          .sort((a, b) => metadata.time[a].localeCompare(metadata.time[b])).at(-1);
        if (!version) throw new Error(`${name} に Bun のタグ以前の npm の版がない`);
        if (pin) pins.splice(pins.indexOf(pin), 1);
        pin = { reference, npm: { name, version } };
        pins.push(pin);
        writeFileSync(file, JSON.stringify(pins, null, 2) + "\n");
      }
      const { name, version } = pin.npm!;
      const at = join(work, "npm-ports", `${name.replace(/\//g, "_")}-${version}`);
      if (!existsSync(join(at, "package/package.json"))) {
        mkdirSync(at, { recursive: true });
        const packed = JSON.parse(sh(["npm", "pack", `${name}@${version}`, "--ignore-scripts", "--json", "--pack-destination", at], root))[0].filename;
        sh(["tar", "xzf", join(at, packed), "-C", at], work);
      }
      const files = readdirSync(join(at, "package"), { recursive: true, withFileTypes: true })
        .filter((f) => f.isFile() && (LICENSE_FILE.test(f.name) || /^readme/i.test(f.name))).map((f) => join(f.parentPath, f.name).slice(at.length + 1));
      let texts = sourceNotices(at, files);
      if (!texts.length) {
        const manifest = readFileSync(join(at, "package/package.json"), "utf8"), license = JSON.parse(manifest).license;
        if (typeof license !== "string" || !/^[\w.-]+$/.test(license)) throw new Error(`${name}@${version} に許諾の原文がない`);
        const body = license === "MIT" ? MIT : await get(`https://raw.githubusercontent.com/spdx/license-list-data/main/text/${license}.txt`);
        texts = [manifest, body];
      }
      notices.push({ title: `${reference} (${name}@${version})`, texts });
      continue;
    }
    if (!pin) {
      const m = reference.match(/github\.com[/:]([^/]+\/[^/#?]+?)(?:\.git)?(?:\/(?:blob|tree)\/([^/]+))?(?:\/|$)/);
      if (!m) throw new Error(`${reference} の移植元を GitHub の commit に固定できない`);
      const repo = m[1]!, ref = m[2];
      // LICENSE のリンクが特定の commit・版を指定する場合は、その指定を優先する。
      const commit = ref && /^(?:[0-9a-f]{7,40}|v?\d[\w.-]*|llvmorg-[\w.-]+)$/.test(ref) ? await commitOf(repo, ref)
        : (await api(`repos/${repo}/commits?until=${encodeURIComponent(until)}&per_page=1`))[0]?.sha;
      if (!commit) throw new Error(`${reference} に Bun のタグ以前の commit がない`);
      pin = { reference, repo, commit };
      pins.push(pin);
      writeFileSync(file, JSON.stringify(pins, null, 2) + "\n");
    }
    if (!pin.repo || !pin.commit) throw new Error(`${reference} の repo・commit がない`);
    const linked = native.get(pin.repo);
    // 静的にリンクした C・C++ の依存は、その節にソース全部の表示を載せている
    if (linked) { pin.commit = linked.commit; continue; }
    let texts = (await topLicenses(pin.repo, pin.commit)).map((t) => t.text);
    if (!texts.length) texts = (await topLicenses(pin.repo, pin.commit, true)).map((t) => t.text);
    if (!texts.length) {
      const manifest = await raw(pin.repo, pin.commit, "package.json");
      const license = JSON.parse(manifest).license;
      if (typeof license === "string" && /^[\w.-]+$/.test(license)) {
        const body = license === "MIT" ? MIT : await get(`https://raw.githubusercontent.com/spdx/license-list-data/main/text/${license}.txt`);
        texts = [manifest, body];
      }
    }
    if (!texts.length) throw new Error(`${reference} の許諾の原文がない`);
    notices.push({ title: `${reference} (${pin.repo}@${pin.commit})`, texts });
  }
  writeFileSync(file, JSON.stringify(pins, null, 2) + "\n");
  return notices;
}

async function bun(): Promise<string> {
  book = new NoticeBook("B");
  const dir = clone("oven-sh/bun", `bun-v${BUN}`, `bun-${BUN}`);
  const deps = join(dir, "scripts/build/deps");
  const pin = (f: string) => {
    const s = readFileSync(join(deps, f), "utf8");
    return { repo: s.match(/repo: "([^"]+)"/)?.[1], commit: s.match(/_(?:COMMIT|VERSION) = "([0-9a-f]{40})"/)?.[1] };
  };
  // Cargo.toml が path で指す vendor/ のクレートは、ビルドが取ってくる。同じ commit を置く
  for (const [name, file] of [["lolhtml", "lolhtml.ts"], ["rust-argon2", "rust-argon2.ts"]] as const) {
    const at = join(dir, "vendor", name), p = pin(file);
    if (!existsSync(join(at, "Cargo.toml"))) {
      mkdirSync(at, { recursive: true });
      sh(["sh", "-c", `curl -sfL https://codeload.github.com/${p.repo}/tar.gz/${p.commit} | tar xz --strip-components 1`], at);
    }
  }
  const r = await crateNotices(dir, "bun_runtime", TARGETS);
  const toolchain = readFileSync(join(dir, "rust-toolchain.toml"), "utf8").match(/channel = "nightly-(\d{4}-\d\d-\d\d)"/)![1]!;
  const channel = await get(`https://static.rust-lang.org/dist/${toolchain}/channel-rust-nightly.toml`);
  const rustCommit = channel.match(/\[pkg\.rust\][^[]*?git_commit_hash = "([0-9a-f]+)"/)![1]!;
  const std = await rustStd(rustCommit);

  const c: Notice[] = [], cExpr: string[] = [];
  const native = new Map<string, { commit: string }>();
  for (const f of readdirSync(deps).filter((f) => f.endsWith(".ts")).sort()) {
    const name = f.replace(/\.ts$/, "");
    if (C_SKIP.has(name)) continue;
    const p = pin(f);
    if (!p.repo || !p.commit) throw new Error(`${f} の repo か commit が読めない`);
    if (!C_SPDX[name]) throw new Error(`${name}（${p.repo}）の SPDX の式を C_SPDX に足す`);
    const texts = (await topLicenses(p.repo, p.commit)).map((t) => t.text);
    for (const x of C_EXTRA[name] ?? []) texts.push(await raw(p.repo, p.commit, x));
    // 最上位の許諾のファイルが各ファイルの著作権者を挙げきらない（libarchive の COPYING など）ので、ソース全部の表示も残す
    texts.push(...scan(p.repo, p.commit));
    if (!texts.length) throw new Error(`${p.repo}@${p.commit} に許諾の原文がない`);
    c.push({ title: `${name} (https://github.com/${p.repo}/tree/${p.commit}, ${C_SPDX[name]})`, texts });
    native.set(p.repo, { commit: p.commit });
    cExpr.push(C_SPDX[name]);
    if (name === "tinycc") sources.push({ file: `tinycc-${p.commit.slice(0, 10)}.tar.gz`, repo: p.repo, ref: p.commit });
  }
  const webkit = readFileSync(join(deps, "webkit.ts"), "utf8").match(/WEBKIT_VERSION = "([0-9a-f]{40})"/)![1]!;
  // Bun の WebKit の prebuilt に入るのは JavaScriptCore・WTF・bmalloc。Bun が写した WebCore のファイルは Bun のソースの側で拾う
  const wk: Notice[] = [{ title: `oven-sh/WebKit@${webkit.slice(0, 10)}`, texts: [...await Promise.all(WEBKIT_FILES.map((f) => raw("oven-sh/WebKit", webkit, f))), ...scan("oven-sh/WebKit", webkit, ["/Source/JavaScriptCore/", "/Source/WTF/", "/Source/bmalloc/"])] }];
  const icuVersion = JSON.parse(await raw("oven-sh/WebKit", webkit, "icu/source.json")).version;
  const icu: Notice[] = [{ title: `ICU ${icuVersion}`, texts: [await raw("unicode-org/icu", `release-${icuVersion}`, "LICENSE"), ...scan("unicode-org/icu", `release-${icuVersion}`, ["/icu4c/source/common/", "/icu4c/source/i18n/", "/icu4c/source/stubdata/"])] }];
  const flags = readFileSync(join(dir, "scripts/build/flags.ts"), "utf8"), image = readFileSync(join(dir, "scripts/build/ci-images/spec.ts"), "utf8");
  if (!["-static-libstdc++", "-static-libgcc"].every((s) => flags.includes(s)) || !GCC.archives.every((s) => image.includes(s))) throw new Error("Bun の Linux GNU のリンク設定と GCC sysroot の固定情報を点検する");
  const gcc: Notice[] = [{ title: `GCC ${GCC.version} libstdc++, libgcc (Ubuntu ${GCC.package}, ${GCC_SPDX})`, texts: [
    readFileSync(join(out, `gcc-${GCC.version}-ubuntu.txt`), "utf8"),
    ...await Promise.all(["COPYING", "COPYING3", "COPYING.RUNTIME"].map((f) => raw("gcc-mirror/gcc", GCC.commit, f))),
    ...scan("gcc-mirror/gcc", GCC.commit, ["/COPYING*", "/libgcc/", "/libstdc++-v3/include/", "/libstdc++-v3/libsupc++/", "/libstdc++-v3/src/", "/libiberty/cp-demangle*", "/include/demangle.h", "/include/ansidecl.h", "/include/libiberty.h", "/gcc/libgcc2.*", "/gcc/unwind*", "/gcc/gthr*", "/gcc/tsystem.h"]),
  ] }];
  const sqliteVersion = readFileSync(join(dir, "src/jsc/bindings/sqlite/sqlite3.c"), "utf8").match(/#define SQLITE_VERSION\s+"([^"]+)"/)![1];
  const mpl = r.crates.filter((x) => /MPL/.test(x.license));
  sources.push(
    { file: `bun-v${BUN}.tar.gz`, repo: "oven-sh/bun", ref: `bun-v${BUN}` },
    { file: `WebKit-${webkit.slice(0, 10)}.tar.gz`, repo: "oven-sh/WebKit", ref: webkit, exclude: ["LayoutTests", "JSTests", "PerformanceTests", "ManualTests", "Websites", "WebDriverTests"] },
    ...mpl.map((x) => ({ file: `${x.name}-${x.version}.crate`, url: `https://static.crates.io/crates/${x.name}/${x.name}-${x.version}.crate` })),
  );
  const expr = (t: Target) => and("MIT", BUN_SPDX, WEBKIT_SPDX, ...cExpr, r.expr(t), "MIT OR Apache-2.0", "Apache-2.0 WITH LLVM-exception", ...(LINUX.includes(t) ? [ICU_SPDX, "blessing", GCC_SPDX] : []));
  const upstream = await raw("oven-sh/bun", `bun-v${BUN}`, "LICENSE.md");
  const ports = await bunPortNotices(upstream, native);
  const fallbacks = join(dir, "src/node-fallbacks");
  sh(["bun", "install", "--frozen-lockfile", "--ignore-scripts"], fallbacks);
  // polyfill は node_modules の JS をまとめて Bun に入れる。入れ子の node_modules も 1 つずつのパッケージとして数える
  const fallbackNotices: Notice[] = readdirSync(join(fallbacks, "node_modules"), { recursive: true, encoding: "utf8" })
    .filter((f) => /(^|\/node_modules\/)(@[^/]+\/)?[^/@]+$/.test(f) && existsSync(join(fallbacks, "node_modules", f, "package.json"))).sort()
    .map((f) => { const at = join(fallbacks, "node_modules", f); return { title: f, texts: sourceNotices(at, shipped(at)) }; });
  const inTree: Notice[] = [{ title: `oven-sh/bun@bun-v${BUN} sources in src/, packages/bun-usockets and packages/bun-uws`, texts: sourceNotices(dir, sh(["git", "ls-files", "-z", "src", "packages/bun-usockets", "packages/bun-uws"], dir).split("\0").filter((f) => f && !NOT_SHIPPED.test(f) && existsSync(join(dir, f)) && statSync(join(dir, f)).isFile())) }];
  return [
    ...Object.keys(TARGETS).map((t) => `SPDX-License-Expression ${t}: ${expr(t as Target)}`),
    "",
    `Bun ${BUN}`,
    `Source and license: https://github.com/oven-sh/bun/blob/bun-v${BUN}/LICENSE.md`,
    "",
    upstream.trim(),
    "",
    "## Additional notices collected by kumu",
    "",
    `The LICENSE.md table above omits some components and the full license texts. We used scripts/build/deps and Cargo.lock from Bun ${BUN} to identify components included in the three kumu targets (${Object.keys(TARGETS).join(", ")}).`,
    "",
    "## LGPL components and rebuilding kumu",
    "",
    `The standalone binary uses \`bun build --compile\` to append kumu JavaScript to the Bun ${BUN} executable. Bun statically links JavaScriptCore and WebKit (LGPL-2.0-or-later and LGPL-2.1-or-later) and tinycc (LGPL-2.1-or-later).`,
    "To replace these libraries with modified versions, rebuild kumu as follows.",
    "",
    `1. Install the prerequisites in Bun's CONTRIBUTING.md and build Bun with your modified WebKit (see JavaScriptCore above). Use oven-sh/WebKit commit ${webkit} (WEBKIT_VERSION in scripts/build/deps/webkit.ts) and edit it after sync-webkit-source.`,
    "   To modify tinycc too, extract the archive to a separate absolute path. From the Bun root, run `git -C <absolute-tinycc-path> apply <absolute-bun-path>/patches/tinycc/tcc.h.patch` before editing.",
    "   Build with `bun scripts/build.ts --profile=debug-local --build-dir=build/debug-local --local-deps=tinycc=<absolute-tinycc-path>`. The local-deps option preserves local edits and skips automatic patching, so apply the patch manually as above.",
    `2. In the corresponding kumu source tree (tag v<version> at ${repoUrl}), run \`bun install --frozen-lockfile\` followed by`,
    "   `bun build --compile --compile-executable-path <rebuilt-bun> packages/cli/src/cli.ts --outfile kumu`.",
    "   The executable passed to `--compile-executable-path` is embedded as supplied. Running the rebuilt Bun with `--compile` for the same OS and CPU also embeds it by default.",
    "3. Verify the build with `sh tools/smoke_bin.sh ./kumu`.",
    "",
    "Each release records the embedded Bun version and SHA-256 in `bun-runtime-<target>.txt`.",
    `The corresponding sources for Bun ${BUN}, oven-sh/WebKit, tinycc, the MPL-2.0 crates and resvg-js are archived at ${repoUrl}/releases/tag/${release}.`,
    "",
    `### oven-sh/WebKit ${webkit} (${WEBKIT_SPDX})`,
    "",
    "Copyright notices from JavaScriptCore, WTF and bmalloc files and the WebKit license files.",
    "",
    section("####", wk),
    `### ICU ${icuVersion} (${ICU_SPDX}, ${LINUX.join(", ")} only. macOS uses the system libicucore)`,
    "",
    section("####", icu),
    `### SQLite ${sqliteVersion} (blessing, ${LINUX.join(", ")} only. macOS uses the system libsqlite3)`,
    "",
    "SQLite is in the public domain and carries the following blessing in place of a copyright notice.",
    "",
    "    May you do good and not evil.",
    "    May you find forgiveness for yourself and forgive others.",
    "    May you share freely, never taking more than you give.",
    "",
    "### Statically linked C and C++ libraries",
    "",
    section("####", c),
    "### Code ported to or bundled with Bun",
    "",
    "License files and copyright and license comments in src/ and the statically linked packages/bun-usockets and packages/bun-uws. This includes attribution for code ported into workspace crates.",
    "",
    section("####", inTree),
    "### Original license texts for Bun ports and polyfills",
    "",
    "Each GitHub and npm reference in upstream LICENSE.md has a corresponding text from the revision pinned in bun-*-ports.json. The previous section also retains notices found in Bun.",
    "",
    section("####", ports),
    "### npm dependencies of polyfills, including transitive dependencies",
    "",
    "License texts from node_modules installed with --frozen-lockfile and --ignore-scripts using src/node-fallbacks/bun.lock. This includes transitive dependencies absent from the upstream table.",
    "",
    section("####", fallbackNotices),
    "### Rust crates",
    "",
    `Crates outside the Bun workspace listed by \`cargo tree -p bun_runtime --target <triple> -e normal,no-proc-macro\`. The archive above also includes crates.io sources for the MPL-2.0 crates (${mpl.map((x) => `${x.name} ${x.version}`).join(", ")}).`,
    "",
    section("####", r.notices),
    `### Rust standard library (MIT OR Apache-2.0, built from source using nightly-${toolchain})`,
    "",
    section("####", std),
    `### Statically linked GCC runtime (${LINUX.join(", ")} only)`,
    "",
    `Linux GNU builds statically link libstdc++ and libgcc using -static-libstdc++ and -static-libgcc. Bun pins GCC sysroot ${GCC.package} in scripts/build/ci-images/spec.ts.`,
    `The following includes the package copyright file, runtime notices for GCC ${GCC.version} (https://github.com/gcc-mirror/gcc/tree/${GCC.commit}), the GPL and the GCC Runtime Library Exception.`,
    "GCC Runtime Library Exception 3.1 grants additional permission to distribute eligible code in executable form combined with Independent Modules. The MIT license for kumu itself remains unchanged.",
    "",
    section("####", gcc),
    "## License texts",
    "",
    "The [B] references above point to these texts. Identical blocks appear once.",
    "",
    book.appendix("###"),
  ].join("\n");
}

type Source = { file: string; repo?: string; ref?: string; exclude?: string[]; url?: string; path?: string };
const sources: Source[] = [];
const release = `sources-bun-v${BUN}-resvg-v${RESVG.version}`;
const files = { [`lindera-wasm-${LINDERA}.txt`]: await lindera(), [`resvg-wasm-${RESVG.version}.txt`]: await resvg(), [`webp-${WEBP.version}.txt`]: await webp(), [`bun-${BUN}.txt`]: await bun() };
for (const [f, text] of Object.entries(files)) writeFileSync(join(out, f), text.trimEnd() + "\n");
writeFileSync(join(out, "sources.json"), JSON.stringify({ release, files: sources }, null, 2) + "\n");
console.log(`${Object.keys(files).join("、")}・sources.json を ${out} に書いた`);

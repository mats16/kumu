# Bundled dependency licenses (#38)

This document records how we handle license notices, LGPL relinking and MPL source distribution for npm tarballs, standalone executables and wheels. It records project decisions and observations, without offering legal advice. `tools/licenses.ts` builds `THIRD_PARTY_LICENSES.md` from npm dependency licenses and supplemental files in `tools/licenses/<name>-<version>.txt`.

## Supplemental files

| File | Contents | Origin |
|---|---|---|
| `lindera-wasm-7.4.0.txt` | 81 external runtime crates and the Rust standard library | `gen_notices.ts` |
| `resvg-wasm-2.6.2.txt` | MPL-2.0 text, 107 Rust crates in wasm including source copyright lines, Rust standard library | `gen_notices.ts` |
| `webp-1.5.0.txt` | Source notices for libwebp and the Emscripten 2.0.34 runtime (musl, libc++, libc++abi, compiler-rt) | `gen_notices.ts` |
| `gcc-13.1.0-ubuntu.txt` | Ubuntu GCC package copyright from Bun's GNU/Linux sysroot, identical on both CPUs | See GCC runtime below |
| `bun-1.4.5.txt` | Bun LICENSE.md, components missing from its table, source copyright and license texts | `gen_notices.ts` |
| `claude-agent-sdk-0.3.339.txt` | `LicenseRef-Anthropic-Claude-Agent-SDK` for the SDK JavaScript. The package’s `LICENSE.md` supplies its own notice. The supplement covers Zod, MCP SDK, Ajv, OpenTelemetry API and related code embedded in `sdk.mjs`. | npm package notices. The SDK embeds `@opentelemetry/api` 1.9.0, independently of the workspace version. |
| `budoux-0.9.3.txt` | LICENSE missing from npm | Added manually |
| `saxes-6.0.0.txt` | LICENSE missing from npm | Upstream v6.0.0 tag |
| `resvg-wasm-2.6.2.Cargo.lock` | Reconstructed dependency versions for resvg-js v2.6.2 | See resvg-wasm below |
| `sources.json` | Corresponding source archive manifest | `gen_notices.ts` |

Each supplemental file starts with `SPDX-License-Expression[ <target>]: <expression>` for all licenses the dependency brings in. `licenses.ts` prefers this field over `package.json`'s `license`.

When upgrading `@resvg/resvg-wasm`, `lindera-wasm` or `@jsquash/webp`, review and update the corresponding `RESVG`, `LINDERA` or `WEBP` version in `gen_notices.ts`, source commits, toolchains and the resvg lockfile. Generation rejects installed versions that differ from the pins. Packaging rejects versions without supplemental files. After these updates or a Bun upgrade, run `GITHUB_TOKEN=$(gh auth token) bun tools/gen_notices.ts` with cargo and access to GitHub and crate proxies. Allow several minutes. Review and commit the diff. New dependencies in Bun's `scripts/build/deps` require license review and an entry in `C_SPDX`. Generation also stops for crates missing license text. If neither the crate nor its repository contains the text and Cargo.toml specifies a single license, use SPDX's text and leave unknown copyright holders unspecified (safer-bytes and selectors).

`bun-<version>-ports.json` lists every GitHub and npm reference in upstream LICENSE.md and pins each original license to a commit or npm version. Explicit revisions take precedence. Otherwise use the latest revision before the Bun tag timestamp. This preserves original notices alongside per-file attributions without establishing the exact revision used for each port.

### Claude Agent SDK

The standalone executable, wheels and npm tarball embed the JavaScript from `@anthropic-ai/claude-agent-sdk` 0.3.339. The user installs Claude Code separately. Each user authenticates with their own credentials.

The SDK's `LICENSE.md` reserves rights and links to [Anthropic’s legal agreements](https://code.claude.com/docs/en/legal-and-compliance). The [SDK overview](https://code.claude.com/docs/en/agent-sdk/overview) points to the [Commercial Terms](https://www.anthropic.com/legal/commercial-terms). Section A.1 covers use in products for end users, subject to the restrictions in D.4. Anthropic also [documents bundling with Bun](https://code.claude.com/docs/en/agent-sdk/typescript#compile-to-a-single-executable).

**Public redistribution remains unconfirmed.** These sources describe product use and compilation. We found no explicit grant for publishing copies of the SDK JavaScript in all three formats. `LicenseRef-Anthropic-Claude-Agent-SDK` identifies the notice only.

[GitHub Actions artifacts](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts) are downloadable by signed-in repository readers before a release exists. Leave `APPROVED_CLAUDE_AGENT_SDK` empty in [release.yml](../.github/workflows/release.yml) until the agreement or confirmation from Anthropic covers the standalone executable, wheels and npm tarball. Record the basis, SDK version and formats here in the same change that sets the approved version. An SDK upgrade requires a new check.

### Lindera

The v7.4.0 workspace includes Cargo.lock. The generator checks versions found in the WASM against the default-feature runtime graph from `cargo tree --locked -p lindera-wasm --target wasm32-unknown-unknown -e normal,no-proc-macro`. The npm notice covers the eight Lindera workspace crates. The supplement includes the other crates and Rust library notices from the compiler commit embedded in the WASM. The kanaria 0.2.0 crate declares MIT and names its author in Cargo.toml but omits the license file. The supplement uses the standard MIT text for that version.

The CLI bundles the MIT-licensed `lindera-wasm` runtime. The patch exports the package's existing WASM file for the Node and standalone builds. Neither distribution includes IPADIC. The optional [Lindera IPADIC release archive](https://github.com/lindera/lindera/releases/download/v7.4.0/lindera-ipadic-7.4.0.zip) retains its own `lindera-ipadic/NOTICE.txt`. Keep the WASM package, export patch, archive version and SHA-256 in `packages/cli/src/japanese/dictionary.ts` in sync.

### resvg-wasm

- The resvg-js `v2.6.2` tag contains only yarn.lock. We reconstructed Cargo.lock by resolving dependencies independently of wasm strings and pinning the newest compatible release before 2024-03-26T13:32:20Z with `cargo update --precise`. We edited the lock directly for subsequently yanked versions including futures 0.3.30 and rgb 0.8.37.
- `woff2` in Cargo.toml refers to a branch. We pinned it to the commit in the wasm path `git/checkouts/woff2-rs-…/88cce4c`. The resvg source is `zimond/resvg` at `3495d870`.
- All 38 paths of the form `registry/src/index.crates.io-…/<crate>-<version>/` in wasm panic messages matched `cargo tree -p resvg-js --target wasm32-unknown-unknown -e normal,no-proc-macro` with the reconstructed lock. `gen_notices.ts` repeats this check and rejects mismatches. The wasm producers section records `rustc 1.76.0-nightly (d86d65bbc 2023-12-10)` and `wasm-bindgen 0.2.92`, consistent with `rust-toolchain` at `nightly-2023-12-11`.
- Notices cover the entire runtime graph, including crates without panic strings. They exclude procedural macros and build-only dependencies.

### @jsquash/webp

npm already included libwebp's BSD-3-Clause text in `codec/LICENSE.codec.md`. The supplement adds Emscripten runtime components in the wasm and JavaScript glue. Versions come from jSquash's `packages/webp/codec/Makefile` (libwebp `d2e245ea`) and `tools/build-cpp.sh` default (emsdk 2.0.34).

### Bun 1.4.5

Bun's LICENSE.md contains a library table and a JavaScriptCore section but lacks full texts and some components. `gen_notices.ts` reads dependency commits from `scripts/build/deps/*.ts` at `bun-v1.4.5`, collects texts for all three targets and includes static runtimes introduced by linker flags and the CI sysroot.

- C and C++ components include boringssl, brotli, c-ares, hdrhistogram (missing from the table), highway, libarchive, libdeflate, libjpeg-turbo (README.ijg), libspng, libwebp, ls-hpack (including xxhash), ls-qpack, lsquic, mimalloc, picohttpparser, tinycc, zlib-ng and zstd. Only Windows uses libuv.
- WebKit (`d6375c72`) includes JavaScriptCore's COPYING.LIB (LGPL-2), WebCore's LICENSE-APPLE, LGPL-2, LGPL-2.1 and WTF dependencies (LLVM, dragonbox, libc++, simde, simdutf).
- Linux includes GCC 13.1.0 libstdc++ and libgcc (`GPL-3.0-or-later WITH GCC-exception-3.1`), ICU 78.3 from WebKit's `icu/source.json` and statically linked SQLite 3.54.1. macOS uses the system libicucore.
- Bun 1.4 uses Rust. `cargo tree -p bun_runtime --target <triple> -e normal,no-proc-macro` identifies 64 external crates absent from LICENSE.md's table, including MPL-2.0 cssparser, selectors and dtoa-short. The standard library comes from nightly-2026-09-15 sources.
- `--compile` embeds the Bun executable. We retain LICENSE.md notices for build tools including the `bun lint` and `bun fmt` ports.
- The generator scans license files and source notices in `src/`, `packages/bun-usockets` and `packages/bun-uws`. Ports such as glob have attributions beyond Bun's MIT license. It also collects all GitHub and npm references from upstream LICENSE.md and transitive npm licenses from `src/node-fallbacks/bun.lock`.

### GCC runtime

For GNU/Linux, Bun's `scripts/build/flags.ts` sets `-static-libstdc++` and `-static-libgcc` outside the dependency tables and Cargo graph. The archives pinned by `glibcSysroot.gccDebs` in `scripts/build/ci-images/spec.ts` contain `libstdc++-13-dev` and `libgcc-13-dev` version `13.1.0-8ubuntu1~20.04.2` for both CPUs. The official Linux x64 Bun ELF also contained the same GCC version in `.comment` and a static libstdc++ probe.

- The archives come from `https://github.com/oven-sh/WebKit/releases/download/gcc-13-focal-debs/gcc-13-focal-<amd64|arm64>.tar.gz`.
- SHA-256 matched Bun's pins for amd64 (`a2b3b6e10b175bbaaefeb3e9e703ca26a97ed6c1f19ca842d3e0b0c8f941e65b`) and arm64 (`be19db90d94c52c6061280bbadcaad9b09db1e9f2e77a12f8c18c5425d2eb056`). Generation checks upstream values and stops for review on changes.
- `gcc-13-base`'s `/usr/share/doc/gcc-13-base/copyright` was identical on both architectures (SHA-256 `8ba50f4dfe8dadecf284eded29df23e05824a417e814b86b113b4c924a795bd5`). The notice covers all of GCC. The executable includes only the linked components.
- `gen_notices.ts` also collects the GPL, GCC Runtime Library Exception, libgcc and libstdc++ implementation headers and demangler notices from GCC 13.1.0 at `cc035c5d8672f87dc8c2756d9f8367903aa72d93`.

Only Linux binaries and wheels include the GCC expression. macOS uses the system C++ library. The project relies on the GCC Runtime Library Exception 3.1 for executables combining the runtime with Independent Modules. kumu's own code remains MIT. Notices include the GNU GPL and the exception in full.

## SPDX expressions by artifact

`licenses.ts` combines supplemental and npm expressions with AND, flattens conjunctions, removes duplicate terms and writes the result at the start of `THIRD_PARTY_LICENSES.md`.

| Artifact | Expression | Destination |
|---|---|---|
| npm tarball | `SPDX-License-Expression: …` combining kumu's MIT, npm dependencies and the resvg-wasm and webp supplements | `dist/npm/package.json`'s `license` via `build_npm.ts` |
| Standalone binary | `SPDX-License-Expression <target>: …` adding Bun and, on Linux, ICU and SQLite's `blessing` | Start of `THIRD_PARTY_LICENSES.md` |
| Wheel | Same target expression as the binary | METADATA `License-Expression` via `build_wheel.py`, checked in release.yml by `packaging`'s `canonicalize_license_expression` |

Preserve OR alternatives, including jszip's `MIT OR GPL-3.0-or-later` and zstd's `BSD-3-Clause OR GPL-2.0-only`. No dependency is GPL-only.

## Rebuilding LGPL components

A standalone binary embeds kumu JavaScript in Bun. Bun statically links JavaScriptCore and WebKit (LGPL-2.0-or-later, LGPL-2.1-or-later) and tinycc (LGPL-2.1-or-later). Users can rebuild with modified versions.

On 2026-12-04 we tested `bun build --compile` on darwin-arm64 with Bun 1.4.5. We changed the JavaScriptCore message `Array length must be a positive integer of safe magnitude.` in the executable and applied an ad hoc signature.

- For native builds with no `--target` or with `--target=bun-darwin-arm64`, the modified Bun embedded itself without downloading another runtime.
- The distributed Bun embedded the supplied executable with `--compile-executable-path <modified-bun>`.
- Building `packages/cli/src/slides.ts` with the modified Bun passed `smoke_bin.sh`. `BUN_BE_BUN=1 ./kumu t.js` printed the modified message.
- The unmodified distribution retained the original message.

`release.yml` pins the embedded runtime to the runner's executable via `--compile-executable-path "$(command -v bun)"`. Release assets include `bun-runtime-<target>.txt` with `bun --revision` and SHA-256.

`gen_notices.ts` includes these rebuild instructions in the Bun section of `THIRD_PARTY_LICENSES.md`.

1. Follow Bun's CONTRIBUTING.md for prerequisites and LICENSE.md for a WebKit build. Modify WebKit after `sync-webkit-source`. For tinycc, unpack the archive at a separate absolute path, use `git apply` on Bun's `patches/tinycc/tcc.h.patch`, then make changes. Run `bun scripts/build.ts --profile=debug-local --build-dir=build/debug-local --local-deps=tinycc=<absolute-path>` at the Bun root. Local dependencies skip downloading and automatic patches.
2. At the matching kumu tag, run `bun build --compile --compile-executable-path <rebuilt-bun> packages/cli/src/cli.ts --outfile kumu`.
3. Run `smoke_bin.sh`.

All three steps passed on darwin-arm64 on 2026-12-04 with `bun-v1.4.5`, archived WebKit `d6375c72` and tinycc `05f0fafa`, LLVM 23.1.7 and Rust nightly-2026-09-15. We changed error messages in WebKit's `ArrayConstructor.h` and `ArrayPrototype.cpp` and added a marker in tinycc's `tcc_new()` after applying Bun's patch.

For unpacked archives, run the following from the Bun root. `BUN_WEBKIT_PATH` selects WebKit and `--local-deps` preserves local tinycc changes. Keep `build-dir` inside the Bun repository so Ninja can locate the root during reconfiguration.

```sh
BUN_WEBKIT_PATH=<absolute-webkit-path> bun scripts/build.ts --profile=debug-local --build-dir=build/debug-local --local-deps=tinycc=<absolute-tinycc-path>
```

`new Array(-1)` and `bun:ffi`'s `cc()` in `build/debug-local/bun-debug` produced the JSC and tinycc markers. Embedding that runtime in kumu with `--compile-executable-path` produced both markers under `BUN_BE_BUN=1` and passed `smoke_bin.sh`. The debug runtime served only for verification.

## Per-file notices

Our BSD, MIT and zlib distribution process includes copyright, conditions and disclaimers without bundling all sources. Top-level LICENSE and COPYING can omit individual authors. For example, libarchive's COPYING refers to per-file notices. `tools/source_notices.ts` preserves source notice blocks intact.

- Scan **all sources** of components that can ship. A compilation graph can miss headers, generated code or other languages. Scan entire C and C++ repositories at `scripts/build/deps` commits, JavaScriptCore, WTF and bmalloc in WebKit, common, i18n and stubdata in ICU, Bun's `src/`, `packages/bun-usockets`, `packages/bun-uws`, polyfill node_modules, Rust crates, libwebp, Emscripten `system/lib` and bundled npm JavaScript.
- `NOT_SHIPPED` excludes tests (including `test_data`, `test-data` and `testdata`), benchmarks, examples, documentation and `win32` before reading. This avoids treating encoding test bytes as UTF-8.
- Collect complete license, NOTICE and PATENTS files, README license sections and full comments mentioning licensing regardless of extension or length. For unsupported syntax or attributions outside comments, preserve blank-line-delimited paragraphs so wrapped author names survive.
- Keywords identify candidate blocks only. For example, zlib's restrictions can span paragraphs without further license keywords.
- Reference blocks per component by numbers such as `[B12]`. Store exact duplicates once at the end of the supplement, preserving all copyrights, conditions, disclaimers, punctuation, addresses and appendices. Keep text and holders together without truncation. Group headings for identical sets of blocks. Archive compression handles residual repetition.
- `licenses.ts` uses the same process for npm with IDs such as `[N12]`. This captures Jean-loup Gailly and Mark Adler in individual pako files.

Sizes on 2026-12-04 excluded source archives. Conservatively preserving complete blocks can include surrounding explanations, data or code.

| Artifact | Supplements | Distributed `THIRD_PARTY_LICENSES.md` |
|---|---|---|
| npm tarball | resvg-wasm 367 KB, webp 962 KB | 2.35 MB (431 KB gzipped) |
| Standalone binary and wheel | Above plus Bun 9.64 MB | 12.0 MB (1.79 MB gzipped, wheel uses deflate) |

Exact deduplication costs more space than trimming text but avoids interpreting and dropping conditions. Compression further reduces duplication.

Bundling native dependencies and WebKit sources would add about 480 MB compressed. The release below supplies LGPL and MPL sources separately.

**Limits.** Preserving text and finding it are separate problems. Review generated output for attributions outside recognized files, comments, README license sections or copyright statements. Bun uses prebuilt WebKit and ICU. We identified their source commits but have not established byte-for-byte provenance.

## Corresponding source distribution

For LGPL-2.1 `6(d)` we maintain a copy on this repository's GitHub Releases so access does not depend on upstream repositories remaining available.

- The `release` field in `tools/licenses/sources.json` currently names `sources-bun-v1.4.5-resvg-v2.6.2`. It includes SHA256SUMS, Bun 1.4.5, oven-sh/WebKit `d6375c72` (excluding tests, benchmarks and sites such as LayoutTests), tinycc `05f0fafa` and MPL-2.0 components (resvg-js v2.6.2, zimond/resvg, woff2-rs, reconstructed Cargo.lock and Bun's cssparser, selectors and dtoa-short .crate archives).
- All kumu versions with the same Bun and resvg-wasm versions use one immutable copy. `sources.yml` rejects an existing release name.
- Run `.github/workflows/sources.yml` manually. It calls `tools/archive_sources.sh`.
- The `release` job in `release.yml` calls `sh tools/archive_sources.sh --check` to verify publication and completeness. Draft or missing assets block publication of the kumu draft and downstream npm and PyPI jobs in `publish.yml`.
- The matching tag in this repository contains kumu sources, `bun.lock` and `.bun-version`.

Running `archive_sources.sh` locally on 2026-12-04 produced about 510 MB total. WebKit accounted for 389 MB, Bun 97 MB, resvg-js 18 MB, zimond/resvg 8.6 MB and tinycc 1.1 MB. Other files were under 1 MB each. All fit the 2 GiB GitHub Releases limit per file.

For MPL-2.0 section 3.2(a), notices explain how to obtain the archived sources. We use the MPL crates in resvg-wasm and Bun unmodified and keep kumu's own code under MIT.

## Previous releases

The published `v0.1.0-rc.2` (GitHub Releases and npm `d2slides@0.1.0-rc.2` via publish.yml) lacks these notices. `v0.1.0-rc.1` remained a draft.

- npm omitted Rust crates and Emscripten.
- Binaries also omitted Bun component texts, LGPL texts and a source copy.

The following release supersedes rc.2. The sources.yml archive also covers rc.2 because both used Bun 1.4.5 and resvg-wasm 2.6.2. The published rc.2 THIRD_PARTY_LICENSES.md and npm `license` cannot be edited retroactively. Publish a new candidate and have an authorized maintainer direct users to it with `npm deprecate`.

### elkjs 0.11.0

Canvas layout uses EPL-2.0 elkjs. Bun applies `patches/elkjs@0.11.0.patch` at installation for Bun environment detection, an unnecessary external require in the browser bundle and JavaScriptCore globalThis support. On upgrades, update the patch and `tools/licenses/elkjs-0.11.0.txt` and verify Bun, the Node distribution and browsers. npm includes the modified worker, API source and patch under `sources/elkjs/`. The Slides compiler has no elkjs dependency.

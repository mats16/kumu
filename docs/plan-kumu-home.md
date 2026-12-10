# `~/.kumu` へのキャッシュ・状態集約と `KUMU_HOME` 設計（計画）

追記（2026-12-10）: 書体キャッシュは CLI の設定・環境変数・オプションによる変更を廃止し、`$KUMU_HOME/cache/fonts` に固定した。以下の `--fonts`・`KUMU_FONTS` に関する記述は当初の計画。

状態: [#137](https://github.com/mats16/kumu/issues/137) で実装（2026-12-09）。以下は実装前にレビューした調査・設計の記録。issue #12 の D2 に対応する。

## 1. 目的と背景

現在、kumu がローカルディスクに保持するキャッシュや実行状態は複数の場所に散在しており、アイコン画像に至ってはローカルキャッシュが存在しない。

- フォントキャッシュは `~/.cache/kumu/fonts` にある。
- Google Slides のビルド・エンコード用キャッシュやレート制限状態は `/tmp` や OS の `tmpdir()` に散らばっており、OS 再起動で消失するほか、旧 `ai-desktools`（Python 版）時代のパス名・遺物ファイルが残っている（[plan-architecture-review.md](plan-architecture-review.md) D2）。
- Iconify アイコン画像はローカルにキャッシュされず、`render`・`html`・`serve`・`compare` のたびに毎回 `wsrv.nl` へ HTTP リクエストが走る。オフライン環境ではアイコンを描けない。

本計画では、将来的にユーザー設定ファイル等も置ける **`~/.kumu`（`KUMU_HOME`）** を kumu のルートディレクトリとして定め、再取得・再生成可能なキャッシュ群を **`~/.kumu/cache/`**、短命なプロセス間ランタイム状態を **`~/.kumu/state/`** 配下に集約する。

---

## 2. 現状の棚卸し

### 2.1 集約・整理の対象

| # | データ | 現在の場所 / 状態 | 定義箇所 | 移行・整理方針 |
|---|---|---|---|---|
| 1 | **Google Fonts TTF** | `~/.cache/kumu/fonts/<Family>-<weight>.ttf` | `packages/slides-render/src/html.ts:87`、`raster.ts:254` | `~/.kumu/cache/fonts/` へ移設。書き込みを一時ファイル＋`renameSync` の原子置換に変更 |
| 2 | **Iconify アイコン画像** | **未キャッシュ**（描画のたびに `wsrv.nl` へ毎回取得） | `packages/slides-render/src/html.ts:24,69` | `~/.kumu/cache/icons/` に新規キャッシュ追加（`node.kind === "icon"` の `wsrv.nl` PNG のみ対象） |
| 3 | **Iconify 存在確認済み一覧** | `<tempDir>/slides_iconify_ok_<user>`（再起動で消失） | `packages/slides-google/src/google/build.ts:285` | `~/.kumu/cache/icons/verified.txt` へ移設 |
| 4 | **`fit: cover` 用ダミー PNG** | `<tmpdir>/kumu-slides-fit/<name>`（枠比ごとの単色 PNG・再起動で消失） | `packages/slides-google/src/fit-png.ts:21` | `~/.kumu/cache/fit/` へ移設 |
| 5 | **Slides ビルド済み画像 URL 記録 (`placed`)** | `/tmp/slides_<pid先頭8桁>/images.json`（`/tmp` 固定・Windows 非対応） | `packages/slides-google/src/google/build.ts:97` | `~/.kumu/cache/slides/<pid>/images.json` へ移設（フル `pid` で衝突回避） |
| 6 | **Slides サムネイル取得レート制限ログ (`THUMB_LOG`)** | `<tempDir>/gapi_thumbnails_<user>`（直近 61 秒のタイムスタンプ） | `packages/google/src/request.ts:110` | `~/.kumu/state/thumbnails-pace` へ移設。不要になる `tempDir()`・`user()`（`request.ts:94,104`）を削除し、`docs.ts:240` は `os.tmpdir()` に変更 |
| 7 | **旧 `ai-desktools` 向け連携ファイル** | `/tmp/slides_<pid先頭8桁>/changed.json`（書き込みのみ）・`shots.json`（削除のみ） | `packages/slides-google/src/google/build.ts:421,495` | kumu 自身は参照していないため廃止（削除） |

### 2.2 `~/.kumu` に寄せないもの（除外）

| データ | 場所 | 除外理由 |
|---|---|---|
| Docs Mermaid 図 PNG | `<doc.json の隣>/mermaid/<sha1-12桁>.png` (`mermaid.ts:13`) | 顧客固有の図がホームディレクトリに残るのを避け、資料フォルダ同梱でのオフライン `lint`（`skills/kumu-docs/SKILL.md:90`）と `fixtures/docs/expected/basic.json` の相対パス前提を維持する |
| 1 回の実行内で作って `finally` で消す短命作業ディレクトリ | `kumu-docs-mermaid-*` (`mermaid.ts:38`)、`kumu-compare-*` (`compare.ts:238`)、`.gallery-*` (`gen_skill_gallery.ts:13`) | 実行中のみの一時作業領域であり OS の `tmpdir()` が適切 |
| `--out` 配下の成果物・差分マーカー | `<out>/.kumu-render.json` (`raster.ts:215`)、`<out>/google/<size>/` (`compare.ts:56`)、`kumu-docs check` の既定出力 (`docs.ts:240`) | コマンド出力先と不可分でありキャッシュルートとは性質が異なる |
| 任意の外部画像 URL（`image` 要素の `https://...`） | `imageResolver` / `resolveImageSizes` | 更新されうる外部画像や署名付き・社内限定 URL を無期限保持すると、古い画像の残留や機密画像の漏洩原因になる |
| Google ADC 認証情報 | `~/.config/gcloud/application_default_credentials.json` | gcloud CLI 管理下のファイル |
| インメモリキャッシュ | `budoux.ts`、`inline.ts`、`renderer.ts` (LRU 256)、`raster.ts` (`WeakMap`) | プロセス終了で破棄される純粋なメモリキャッシュ |

### 2.3 ページハッシュ・期待値（`fixtures/`）への影響

- `fitImage` の保存先が変わっても、`pagesOf`（`packages/slides-google/src/google/build.ts:64-67`）はファイルパスではなく画像の中身の SHA-256 でハッシュを計算するため、`fixtures/slides/parity.json` および Google Slides 上のページ ID には一切影響しない。
- `fixtures/` 内に `kumu-slides-fit` や `/tmp/slides_` のパスは含まれず、既存期待値の書き換えは発生しない。

---

## 3. ディレクトリ構成と環境変数名

### 3.1 環境変数名の選定（OSS 調査と `agent-first.md` 照合）

`~/.<tool>` のように「1 つのツールがキャッシュ・設定・状態・データをまとめて管理する専用ルート」を上書きする環境変数について、主要 OSS の命名慣例と [agent-first.md](agent-first.md) を照合した。

| 候補 | OSS の代表例 | 意味と評価 |
|---|---|---|
| **`KUMU_HOME`**（採用） | `CARGO_HOME` (`~/.cargo`), `RUSTUP_HOME` (`~/.rustup`), `CODEX_HOME` (`~/.codex`), `HF_HOME`, `PIPX_HOME`, `POETRY_HOME`, `GRADLE_USER_HOME` (`~/.gradle`), `GNUPGHOME` (`~/.gnupg`), `PNPM_HOME` | **ツール専用のルートディレクトリ（設定・キャッシュ・状態を包括）**を指す最も広く定着した慣例。AI エージェントの事前知識とも一致し（[agent-first.md](agent-first.md) *Match what agents already assume*）、短く、`~/.kumu` との対応が直感的 |
| `KUMU_BASE_DIR` | 少数（汎用的な親パス `/opt/app` 等に使われがち） | kumu 内では `base` が既に「`doc.json` のフォルダ（`doc.base`）」「`spotlight` の元ページ（`base`）」を意味しており、[agent-first.md](agent-first.md) の「1 語 1 義」と衝突する |
| `KUMU_CACHE_DIR` | `UV_CACHE_DIR`, `PIP_CACHE_DIR` | キャッシュ専用ディレクトリを指す。将来 `~/.kumu` に設定ファイルを置く方針と矛盾する |
| `KUMU_CONFIG_DIR` | `GH_CONFIG_DIR`（`~/.config/gh`） | 設定ディレクトリ専用に見える。キャッシュや状態も置くルートとしては意味が狭い |
| `KUMU_ROOT` | 各種プロジェクトルート指定 | プロジェクトルートやインストール先と誤読されやすい |

### 3.2 `~/.kumu` 配下のレイアウト

キャッシュだけを一括削除（`rm -rf ~/.kumu/cache`）しても将来の設定ファイル等を巻き込まないよう、種別ごとにサブディレクトリを分ける。

```text
~/.kumu/                          # KUMU_HOME（既定）
  cache/                          # いつでも消してよい再取得・再生成可能なキャッシュ
    fonts/                        # Google Fonts TTF（<Family>-<weight>.ttf）
    icons/                        # Iconify アイコン PNG（キーの SHA-256 ハッシュ名 .png）
      verified.txt                # 存在確認済み Iconify 名一覧（1 行 1 件）
    fit/                          # fit: cover 用ダミー PNG（<w>x<h>.png）
    slides/
      <pid>/images.json           # Google Slides 配置済み画像 ID → sourceUrl 記録
  state/                          # プロセス間で共有する短命ランタイム状態
    thumbnails-pace               # Slides API getThumbnail の 61 秒レート制限ログ
  (将来: 設定ファイル等を直下に配置)
```

### 3.3 既存オプション・環境変数との関係と移行方針

- **フォントの解決優先順位:** `--fonts <フォルダ>` > `KUMU_FONTS` > `join(kumuHome(), "cache", "fonts")`
  - 既存の `--fonts` / `KUMU_FONTS` はそのまま維持し、既定値だけ `~/.cache/kumu/fonts` から `~/.kumu/cache/fonts` へ切り替える。
- **旧キャッシュの扱い（1.0.0 未満ルール）:**
  - `AGENTS.md` に従い、`~/.cache/kumu/fonts` を読みに行く後方互換フォールバックや自動移行コードは書かない。初回実行時に再取得する旨と、旧フォルダを削除してよい旨を `docs/release.md` に記載する（以前の `~/.cache/d2slides/fonts` → `~/.cache/kumu/fonts` 移行と同じ方針）。
- **キャッシュの掃除と更新:**
  - `cache/slides/<pid>/` や `cache/icons/` の自動削除・TTL 管理は設けない（1 件数 KB のため）。キャッシュを空にしたい場合や、Iconify 側の図柄更新を取り込み直したい場合は `rm -rf ~/.kumu/cache`（または該当サブディレクトリ）で安全に消去できる旨をスキルとリリースノートに明記する。

---

## 4. 確定した設計判断

1. **Iconify アイコン画像のキャッシュ方式（案 A 採用）:**
   - `imageResolver` が `node.kind === "icon"` に対して取得する `wsrv.nl` 512px PNG を `~/.kumu/cache/icons/<sha256>.png` にそのままキャッシュする。Google Slides が読み込む画像と画素が完全一致するため、`kumu compare` や `fixtures/compare/expected.json` に影響しない。
2. **旧 `ai-desktools`（Python 版）互換パスの廃止（決定済み）:**
   - `build.ts:421,495` の `/tmp/slides_<pid8>/shots.json` 削除と `changed.json` 書き出しを削除する。
   - `THUMB_LOG` は `~/.kumu/state/thumbnails-pace` へ移設し、ほかに使い道がなくなる `tempDir()`・`user()`（`request.ts:94,104`）を削除する。`docs.ts:240` の `kumu-docs check` 既定出力先は `os.tmpdir()` にする。
3. **Docs の Mermaid PNG（現行維持）:**
   - `<doc.json の隣>/mermaid/<hash>.png` のまま維持する（§2.2）。
4. **`KUMU_HOME` の指定方法（環境変数のみ・決定済み）:**
   - 環境変数 `KUMU_HOME` のみで指定し、CLI フラグは追加しない。`CARGO_HOME`・`CODEX_HOME` と同様にツール実行環境のルートであり、デッキごとのビルド設定とは層が異なる。

---

## 5. モジュール・堅牢性設計

### 5.1 パッケージ配置と `KUMU_HOME` を読む層（`packages/core/src/home.ts`）

- [packages/cli/test/boundaries.test.ts](../packages/cli/test/boundaries.test.ts) の依存 DAG では、`google`・`slides-render`・`slides-google`・`docs-google`・`cli` のすべてが `@kumu/core` を参照できる。
- **`packages/core/src/home.ts`** を Node 専用モジュールとして新設し、`boundaries.test.ts` の `browserSource` 除外リスト（現 `["fs-node.ts", "subset.ts"]`）に `"home.ts"` を追加する。これによりブラウザーバンドル（`/compile`・`/viewer`）には一切混入しない。
- **`KUMU_HOME` を読む層の方針（`AGENTS.md` との関係）:**
  - `AGENTS.md` の「The library never reads `desk.toml` or host-specific settings」はブランド設定やワークスペース設定を対象としている。一方 `KUMU_HOME` は `CARGO_HOME` や `GOOGLE_APPLICATION_CREDENTIALS`（`packages/google/src/auth.ts`）と同じ**ツール実行環境のルート**であり、CLI とライブラリの全層で既定キャッシュ／状態パスを統一するため、`@kumu/core/home` の関数内で `process.env.KUMU_HOME` を直接読む（例外として `AGENTS.md` にも 1 行明記する）。
  - 同時に、パス解決はモジュール評価時の定数（`FONTS_DIR`・`ICONS_CACHE_FILE`・`THUMB_LOG`）をすべて廃止して**関数呼び出しごとに解決**し（モジュールグローバル可変状態を持たない）、ライブラリの各 API（`htmlSlides`・`htmlLoaded`・`documentPreview`・`imageResolver`・`fetchFonts`・`GoogleClient` 等）は明示引数（`fontsDir`・`iconsDir`・`thumbsLog` 等）を受け取り、渡された場合は常に `KUMU_HOME` より優先する。

```ts
// packages/core/src/home.ts（構成イメージ）
export function kumuHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.KUMU_HOME ? resolve(env.KUMU_HOME) : join(homedir(), ".kumu");
}
export const fontsCacheDir = (home = kumuHome()): string => join(home, "cache", "fonts");
export const iconsCacheDir = (home = kumuHome()): string => join(home, "cache", "icons");
export const iconsVerifiedPath = (home = kumuHome()): string => join(iconsCacheDir(home), "verified.txt");
export const fitCacheDir = (home = kumuHome()): string => join(home, "cache", "fit");
export const slidesPlacedPath = (pid: string, home = kumuHome()): string => { /* pid 検証の上 join(home, "cache", "slides", pid, "images.json") */ };
export const thumbnailsPacePath = (home = kumuHome()): string => join(home, "state", "thumbnails-pace");
export function writeFileAtomic(file: string, data: string | Uint8Array): void { /* 親ディレクトリ作成 → 同一フォルダの一時ファイルへ書き出し → renameSync */ }
```

### 5.2 セキュリティ・堅牢性

- **パストラバーサル防止:**
  - アイコンキャッシュのファイル名は、`iconify(name, hex)` の URL の SHA-256 ハッシュ（`<sha256>.png`）とする。任意のアイコン名が渡されてもディレクトリ外へ出ない。
  - `slidesPlacedPath(pid)` は `pid` にパス区切り（`/`・`\`）や `..`・空文字が含まれないことを検証（許可文字 `^[A-Za-z0-9_-]+$` 等）して `KumuError` で止める。
- **親ディレクトリの確実な作成（サイレント失敗の防止）:**
  - `GoogleClient.pace()`（`packages/google/src/request.ts:243,267-269`）は `openSync` の FS エラーを黙って `return` するため、`state/` ディレクトリがないと `ENOENT` で**429 回避の待機が黙って効かなくなる**。`openSync` 前に必ず `mkdirSync(dirname(path), { recursive: true })` を実行する（既存と同じ `try` 内で実行し、書き込み不可環境では止めない）。
  - `checkIcons()`（`packages/slides-google/src/google/build.ts:307-309`）も `appendFileSync` のエラーを飲むため、`icons/` がないと確認済み一覧が永遠に溜まらない。`try` ブロックを `mkdirSync(dirname(iconsCacheFile), { recursive: true })` まで広げて親ディレクトリ作成＋追記を行い、作成・書き込みに失敗しても描画・ビルド自体は止めずに続行する。
- **原子書き込みと破損防止:**
  - フォント TTF（`fetchFonts`）・アイコン PNG（`imageResolver`）・`fit` PNG（`fit-png.ts`）・`images.json`（`writePlaced`）の 4 か所すべてで、`packages/core/src/home.ts` の `writeFileAtomic(file, data)` を使う（親ディレクトリ作成 → 同一ディレクトリの一時ファイル書き出し → `renameSync`、失敗時は一時ファイルを掃除）。既存の `fit-png.ts:38-40`・`build.ts:112-114` のインライン処理もこれに統一する。
  - アイコン PNG は読み込み・書き込み時にシグネチャ・IHDR 寸法・チャンク境界と CRC・IDAT・末尾の IEND を検証し、HTML エラーページや切れた HTTP 応答の永続化を防ぐ。不完全な既存キャッシュはミスとして再取得する（PR レビューで原子置換だけでは応答自体の欠損を防げないと確認）。
  - アイコンキャッシュ・`verified.txt`・`placed` の書き込みが権限エラー等で失敗しても、描画やビルド自体は止めずに続行する（フォントだけは既存どおり取得失敗時に停止する）。`fit` PNG はキャッシュへの書き込みが失敗したら OS 一時領域へ原子書き込みして返す。

### 5.3 `imageResolver` のキャッシュ設計

- `packages/slides-render/src/html.ts` の `imageResolver` で、`node.kind === "icon"` から生成した `iconify()` URL の集合を通常の `node.kind === "image"` URL と分けて扱う（通常の外部画像 URL はキャッシュしない）。
- キャッシュのファイルパスを返すヘルパー **`iconCacheFile(url, dir = iconsCacheDir())`** を `html.ts` から export し、オフラインテスト等で事前キャッシュを直接配置しやすくする。
- シグネチャは `imageResolver(deck, fs?, fetchImage?, options?)`（`options?: { iconsDir?: string | null }`）とし、省略時は `iconsCacheDir()` を使う。`iconsDir: null` でキャッシュ無効化、任意パス指定でテスト分離ができる。
- ヒット時: ローカル PNG を読んで `data:image/png;base64,...` を返す（ネットワーク通信なし）。
- ミス時: `fetchImage` で取得 → `r.ok` かつ PNG チャンクの完全性検証を通れば `iconsDir` に `writeFileAtomic` で保存 → `data:image/png;base64,...` を返す（非 PNG やエラー応答はキャッシュしない）。

---

## 6. 実装ステップと影響範囲

各ステップ末で `bun test` と `bunx tsc --noEmit -p .` が通る状態を維持する。

### Step 1: `@kumu/core/home` の新設・境界設定・テスト共通の `KUMU_HOME` 分離
- **追加:**
  - `packages/core/src/home.ts`（パス解決関数群と `writeFileAtomic`）
  - `packages/core/test/home.test.ts`
  - `bunfig.toml`（`[test] preload = ["./tools/test_preload.ts"]`）
  - `tools/test_preload.ts`（`process.env.KUMU_HOME = join(ROOT, "tmp/kumu-home")` を設定。`tmp/` は `.gitignore` 済み。これにより `docs-preview.test.ts:33,36,119` や `scene.test.ts:148-156`、さらに子プロセスを含め、すべての `bun test` が実 `~/.kumu` に書き込まないことを構造的に保証する。実装時の検証で Bun 1.4.5 の `Bun.spawn` は preload の環境変数変更を既定では継承しないと判明したため、CLI を動かすテストの起動箇所に `env: process.env` も明示した）
- **更新:** `packages/cli/test/boundaries.test.ts`（`home.ts` を Node 専用ファイル一覧に追加）
- **テスト:** `kumuHome({})` での既定パス（`~/.kumu/...`）、`KUMU_HOME` 上書き（相対パスの `resolve` 含む）、不正 `pid` 拒否、`writeFileAtomic`（親ディレクトリ作成・原子置換・一時ファイル残留なし）の単体テスト。

### Step 2: フォントキャッシュ移設（`~/.cache/kumu/fonts` → `~/.kumu/cache/fonts`）と `FONTS_DIR` 廃止
- **更新:**
  - `packages/slides-render/src/html.ts`: 定数 `FONTS_DIR` を廃止。
  - 呼び出し元 5 箇所を `fontsCacheDir()` 呼び出しへ変更:
    - `packages/cli/src/slides.ts:234`（あわせて `USAGE` L70 の `--fonts` 説明を既定 `~/.kumu/cache/fonts`・`KUMU_FONTS`・`KUMU_HOME` に更新）
    - `packages/slides-google/src/html-deck.ts:57`
    - `packages/cli/src/document-preview.ts:21`
    - `packages/slides-render/tools/gen_fonts.ts:21`
    - `packages/slides-google/tools/gen_skill_gallery.ts:17`
  - `packages/cli/src/docs.ts:64`（`USAGE` の `--fonts` 説明に既定 `~/.kumu/cache/fonts`・`KUMU_FONTS`・`KUMU_HOME` を明記）
  - `packages/slides-render/src/raster.ts`（`fetchFonts` の書き込みを `writeFileAtomic` に変更）
  - `tools/smoke_bin.sh`: `KUMU_HOME` をシェルの設定に関係なくリポジトリの `tmp/kumu-home` にし、`fonts=${KUMU_FONTS:-$KUMU_HOME/cache/fonts}` とする。`bare()` にも `KUMU_HOME` を渡してアイコンキャッシュ先を揃える
  - `tools/smoke_node.mjs`: 同じく `KUMU_HOME` をリポジトリの `tmp/kumu-home` に固定し、その配下の書体キャッシュで描画する（`bun run test:node` で動作確認）
  - `packages/cli/test/scene.test.ts:65-90`: `mock.module("node:os")` をやめ、子プロセスへ `KUMU_HOME: dir` を渡して `join(dir, "cache/fonts")` に配置する簡素な形へ更新

### Step 3: アイコン画像キャッシュ新設＋アイコン存在確認の移設（`~/.kumu/cache/icons/`）
- **更新:**
  - `packages/slides-render/src/html.ts`: `iconCacheFile` を export し、`imageResolver` にアイコン PNG キャッシュを追加（`writeFileAtomic` 使用）
  - `packages/slides-google/src/google/build.ts`: `ICONS_CACHE_FILE` 定数を廃止し、`checkIcons` の既定先を `iconsVerifiedPath()` に変更。`try` の範囲を `mkdirSync(dirname(iconsCacheFile), { recursive: true })` まで広げて追記する
- **テスト（空状態や隔離が必要なテストは一時 `iconsDir` / `KUMU_HOME` を明示）:**
  - `packages/slides-render/test/html.test.ts`: キャッシュヒット時は `fetchImage` を呼ばないこと、ミス時に保存されること、通常 `image` URL はキャッシュしないこと、非 PNG 応答はキャッシュしないこと。
  - `packages/slides-google/test/google.test.ts`: 親ディレクトリが存在しない状態から `checkIcons()` を呼ぶと `verified.txt` が作成され、2 回目の呼び出しで HEAD 通信が発生しないこと。
  - `packages/cli/test/scene.test.ts`: アイコン付きページもフォント＋アイコンキャッシュ（`iconCacheFile` で事前配置）があれば完全オフライン（`fetch` 禁止）で `render`・`html` できること。

### Step 4: `fit` PNG・`placed`・`THUMB_LOG` の移設と旧 `ai-desktools` 遺物の削除
- **更新:**
  - `packages/slides-google/src/fit-png.ts`: 保存先を `fitCacheDir()` に変更し、L38-40 の一時ファイル＋`renameSync` を `writeFileAtomic` に置換。書き込めない場合は OS 一時領域へフォールバック
  - `packages/slides-google/test/fit-png.test.ts`: `TMPDIR` ではなく一時 `KUMU_HOME` を渡してテスト
  - `packages/slides-google/src/google/build.ts`: `placedPath` を `slidesPlacedPath(pid)` へ移設、`writePlaced`（L112-114）を `writeFileAtomic` に置換、`shots.json` 削除（L421）と `changed.json` 書き出し（L495-499）を削除
  - `packages/google/src/request.ts`: 定数 `THUMB_LOG` と `tempDir()`・`user()` を削除、`GoogleClient` の既定 `thumbsLog` を `thumbnailsPacePath()` に変更、`pace()` で `openSync` 前に `mkdirSync(dirname(path), { recursive: true })` を実行
  - `packages/cli/src/docs.ts:17,240`: `tempDir` import を外し `node:os` の `tmpdir()` に変更
- **テスト:**
  - `packages/slides-google/test/google.test.ts`:
    - `bunfig.toml` の preload により実 `~/.kumu` へは書かれないが、`placed` 等のテストケース間干渉を防ぐためテスト後に当該サブディレクトリを掃除（または一時 `KUMU_HOME` を設定）。
    - `L206` の旧 `THUMB_LOG` / `user()` アサートを、親ディレクトリが存在しない状態から `pace()` がディレクトリを作成して上限到達時に待機するテストへ置き換える。
    - `L386-389`・`L636`・`L782-787` の `/tmp/slides_*`・`changed.json`・`shots.json` 関連テストを削除／移設後パスに合わせて更新する。

### Step 5: スキル・ドキュメント更新と全体検証
- **更新:**
  - `skills/kumu-slides/SKILL.md`: キャッシュ先 `~/.kumu/cache/`（`fonts/`・`icons/`）、`KUMU_HOME` / `KUMU_FONTS`、キャッシュ一括削除（`rm -rf ~/.kumu/cache`）と Iconify 図柄更新時の再取得方法を明記。
  - `skills/kumu-docs/SKILL.md`: `render`・`html`・`serve` が `~/.kumu/cache/fonts` を使うこと、`KUMU_HOME` / `KUMU_FONTS`、`rm -rf ~/.kumu/cache` で消去できることを明記。
  - `docs/release.md`: 非互換変更（`~/.cache/kumu/fonts` → `~/.kumu/cache/fonts`、`/tmp/slides_*` 廃止、`KUMU_HOME` 追加、`rm -rf ~/.kumu/cache` 案内）および L83 のリリース点検手順のパスを更新。
  - `docs/plan-architecture-review.md`: D2 の完了メモ追記。
  - `AGENTS.md`: `@kumu/core` の説明に `home.ts` と `KUMU_HOME` の扱いを 1 行追記。

---

## 7. 検証ゲート

実装完了時に以下をすべて通過させる。

1. `bun test`（全テスト通過、`fixtures/` に差分が出ないこと、実 `~/.kumu` にテスト由来のファイルが作られないこと）
2. `bunx tsc --noEmit -p .`（型エラー 0）
3. `bun test packages/cli/test/boundaries.test.ts`（ブラウザー層へ `node:` / `home.ts` が混入しないこと）
4. `bun test packages/cli/test/browser.test.ts`（`/compile`・`/viewer` バンドル検証）
5. `bun run test:node`（`dist/npm` ビルド・tarball 展開・Node / `npx` / `bunx` / `.d.ts` strict 検査）
6. `bun test packages/cli/test/compare.test.ts`（描画比較の退行がないこと）

## 8. 実装・検証結果（2026-12-09）

- `origin/main`（`f87158f`）へ rebase 後、#137 として実装。
- `bun test`: 1,240 成功・12 skip・0 失敗。skip は opt-in の実 Google API テスト。ブラウザー境界・バンドル・描画比較・ページハッシュの検査を含み、fixtures 差分なし。
- `bunx tsc --noEmit -p .`、`bun run test:node`、単体バイナリのビルド＋`tools/smoke_bin.sh` が成功。
- preload の環境変数を `Bun.spawn` に明示する修正後、影響する Docs / serve の 4 ファイル（41 件）を再検証して成功。オフライン描画も fetch 呼び出し 0 回で成功。初回の検証で子プロセスが実ホームへ作ったフォントは除去し、修正後の検証で実 `~/.kumu` が作成されないことを確認。

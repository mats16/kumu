---
name: release-npm
description: Release kumu to npm and GitHub Releases (version bump, v* tag, draft release, publish). Use when asked 「リリースして」「npm に出して」「rc を出して」「リリースが止まっている」, or to check where a release is stuck.
---

# kumu の npm リリース

決まりと初回の npm 側の設定は [docs/release.md](../../../docs/release.md) にある。先に読む。ここには、エージェントが進める順番と止まりやすい所だけを書く。

## 今どこまで進んだか

ユーザーが指定した版を調べる。指定がなければ、ローカルの作業ブランチではなく、取得し直した `origin/main` の版を使う。

```sh
git fetch origin main
release_version=$(git show origin/main:packages/cli/package.json | jq -r .version)
```

版の指定があれば `release_version` をその値（先頭の `v` は除く）に置き換えてから、以降を実行する。`origin/main` の版と違う場合も、指定された版を診断の対象にする。

```sh
release_tag="v${release_version}"
git ls-remote --exit-code --tags origin "refs/tags/${release_tag}" "refs/tags/${release_tag}^{}"
```

- 対象タグがない（終了コード 2）: その版のタグ push がまだ。別の版のタグがあっても進んだとはみなさない。指定の版が main に入ったかも確かめ、手順 1・2 のどちらが残るかを報告する。
- 認証・通信エラー: タグがないとは判断しない。

タグがあれば、そのタグのコミット・リリース・workflow run を調べる。

```sh
release_sha=$(gh api "repos/{owner}/{repo}/commits/${release_tag}" --jq .sha)
gh release view "$release_tag" --json tagName,isDraft,isPrerelease,publishedAt,url
gh run list --workflow release.yml --event push --branch "$release_tag" --commit "$release_sha" -L 20 --json databaseId,headBranch,headSha,status,conclusion,url
gh run list --workflow publish.yml --event release --branch "$release_tag" --commit "$release_sha" -L 20 --json databaseId,headBranch,headSha,status,conclusion,url
```

- リリースの `tagName` と run の `headBranch`・`headSha` が対象と一致することを確かめる。PR・main の CI や別の版の結果を根拠にしない。API エラーや空の一覧だけで成功・未実行と断定しない。
- タグがあり、対象のリリース自体がまだない: 対象の `release.yml` が進行中か、失敗・キャンセルなどで下書き作成前に止まったかを調べる。失敗なら `gh run view <対象の databaseId> --log-failed` で読む。タグなし・公開待ちとは区別する。
- 対象タグの下書きがある: 手順 3 の中身の確認・公開待ち。
- 対象タグが公開済み: 対応する `publish.yml` を調べる。`waiting` なら environment `npm` の承認待ち、失敗ならその run のログを読む。初回は secret `NPM_TOKEN` の登録漏れも確かめる。`pypi` のジョブは変数 `PYPI_PUBLISH` が `true` のときだけ走る（skipped は正常）。`waiting` なら environment `testpypi`・`pypi` の承認待ち。

## 手順

1. 版を上げる。`main` から分けたブランチで `packages/cli/package.json` の `version` だけを変え、`git commit -s` する。版に `-` があれば（`0.1.0-rc.1`）npm の dist-tag は `next` になる。PR を作るのはユーザーに頼まれたときだけ。
2. 版上げが `main` に入ったら、`main` の先頭にタグを付けて push する。タグは外に出る操作なので、ユーザーに確かめてから。
   ```sh
   git fetch origin main
   git tag v<版> origin/main && git push origin v<版>
   ```
   `release.yml` がタグと版を比べ、テスト・型・tarball・3 つのバイナリを確かめて、下書きのリリースを作る。
3. 下書きの中身（`mats16-kumu-<版>.tgz`・バイナリ・`SHA256SUMS`）を確かめ、GitHub で Publish する。公開は人がする。
4. `publish.yml` が tarball を `SHA256SUMS` と版で確かめて `npm publish` する。結果は https://www.npmjs.com/package/@mats16/kumu で見る。`PYPI_PUBLISH` が入っていれば、同じ run の `pypi` が wheel を TestPyPI（prerelease）か PyPI に出し、`pypi-install` が 3 つの runner で入れて確かめる（docs/release.md）。

## してはいけないこと

- 手元から `npm publish` しない。社用の端末では registry.npmjs.org に繋がらず、`npm view` も失敗する。
- 出した版のタグを付け直さない。npm は同じ版を 2 度出せない。直すときは版を上げる（`-rc.2` など）。
- 手元の `bun test` は Bun 1.4.5（`.bun-version`）で回す。違う版ではビューアーのテストが 1 件落ちる。

---
name: release-npm
description: Release kumu to npm and GitHub Releases, including version bumps, release candidates, tags, drafts and publication. Diagnose stalled releases and identify the next step.
---

# Releasing kumu to npm

Read [docs/release.md](../../../docs/release.md) first for release policy and initial npm setup. This guide covers the sequence and common blockers.

## Identify the release stage

Check the requested version. If none was specified, use the version on a freshly fetched `origin/main`.

```sh
git fetch origin main
release_version=$(git show origin/main:packages/cli/package.json | jq -r .version)
```

For an explicit request, set `release_version` to the requested version without a leading `v`, even if it differs from `origin/main`.

```sh
release_tag="v${release_version}"
git ls-remote --exit-code --tags origin "refs/tags/${release_tag}" "refs/tags/${release_tag}^{}"
```

- Exit code 2 means the exact tag has yet to be pushed. Other tags do not count. Check whether main contains the version bump and report whether step 1 or 2 remains.
- Authentication or network errors leave tag existence unknown.

For an existing tag, check the commit, release and workflow runs.

```sh
release_sha=$(gh api "repos/{owner}/{repo}/commits/${release_tag}" --jq .sha)
gh release view "$release_tag" --json tagName,isDraft,isPrerelease,publishedAt,url
gh run list --workflow release.yml --event push --branch "$release_tag" --commit "$release_sha" -L 20 --json databaseId,headBranch,headSha,status,conclusion,url
gh run list --workflow publish.yml --event release --branch "$release_tag" --commit "$release_sha" -L 20 --json databaseId,headBranch,headSha,status,conclusion,url
```

- Match the release `tagName` and run `headBranch` and `headSha` to the target. Exclude PR, main and other version runs. API errors and empty lists alone cannot establish success or absence.
- For a tag without a release, determine whether `release.yml` is running, failed or was canceled before creating a draft. Read `gh run view <databaseId> --log-failed` for failures. Distinguish this from a missing tag or draft awaiting publication.
- A matching draft awaits inspection and publication in step 3.
- For a published release, check `publish.yml`. A waiting npm job needs approval in the `npm` environment. Inspect the specific failed run's log and check `NPM_TOKEN` on first publication. A skipped `pypi` job is expected unless `PYPI_PUBLISH` is `true`. A waiting job needs approval in `testpypi` or `pypi`.

## Procedure

1. On a branch from `main` change only `version` in `packages/cli/package.json` and use `git commit -s`. A hyphenated version such as `0.1.0-rc.1` selects npm dist-tag `next`. Open a PR only on request.
2. Once the bump reaches `main`, run `git fetch origin main` and record the commit from `git rev-parse origin/main`. Read `version` from `packages/cli/package.json` at that commit. Stop if it is missing or differs from the requested version or the bump in step 1. Confirm the commit and exact `v<version>` tag with the user before creating that tag on the recorded commit and pushing it to `origin`.
   `release.yml` checks the tag against the version, runs tests and type checks, verifies the tarball and three binaries, then creates a draft.
3. Inspect `mats16-kumu-<version>.tgz`, the binaries and `SHA256SUMS` in the draft. A human publishes the release on GitHub.
4. `publish.yml` checks the tarball checksum and version and runs `npm publish`. Verify [the npm package](https://www.npmjs.com/package/@mats16/kumu). With `PYPI_PUBLISH` enabled, `pypi` sends wheels to TestPyPI for prereleases or PyPI for stable releases. `pypi-install` verifies all three platforms. See [release details](../../../docs/release.md).

## Constraints

- Do not run `npm publish` locally. Corporate machines cannot connect to registry.npmjs.org and even `npm view` may fail.
- Never move a published tag. npm rejects duplicate versions. Bump the version for fixes, for example to `-rc.2`.
- Run local `bun test` with Bun 1.4.5 (`.bun-version`). Other versions fail a viewer test.

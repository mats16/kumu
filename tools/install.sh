#!/bin/sh
# Install the standalone kumu binary from GitHub Releases.
# See Standalone installer in skills/kumu-slides/references/install.md.
# KUMU_VERSION       Version such as 0.5.0 or v0.5.0. Defaults to the latest stable release.
# KUMU_INSTALL_DIR   Destination directory. Defaults to ~/.local/bin.
# KUMU_DOWNLOAD_URL  Mirror or test directory URL containing the binary and SHA256SUMS. Overrides KUMU_VERSION.
# Print PATH instructions if needed and leave shell startup files unchanged.
set -eu

err() { echo "kumu のインストール: $*" >&2; exit 2; }

command -v curl >/dev/null || err "curl が要る"

os=$(uname -s)
arch=$(uname -m)
# Rosetta の下の shell は x86_64 と答えるが、Apple Silicon なら arm64 のバイナリが動く
if [ "$os" = Darwin ] && [ "$arch" = x86_64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null)" = 1 ]; then arch=arm64; fi
case "$os/$arch" in
  Darwin/arm64) target=darwin-arm64 ;;
  Linux/x86_64 | Linux/amd64) target=linux-x64 ;;
  Linux/aarch64 | Linux/arm64) target=linux-arm64 ;;
  *) err "$os/$arch 向けのバイナリはない（macOS arm64・Linux x64・Linux arm64 だけ）。Node 24 以上があれば npm install -g @mats16/kumu" ;;
esac
# バイナリは glibc 向け。musl（Alpine など）では起動しない
if [ "$os" = Linux ] && ls /lib/ld-musl-* >/dev/null 2>&1; then
  err "musl の Linux（Alpine など）向けのバイナリはない。Node 24 以上があれば npm install -g @mats16/kumu"
fi

version=${KUMU_VERSION:-}
if [ -n "${KUMU_DOWNLOAD_URL:-}" ]; then
  base=${KUMU_DOWNLOAD_URL%/}
elif [ -n "$version" ]; then
  base=https://github.com/mats16/kumu/releases/download/v${version#v}
else
  base=https://github.com/mats16/kumu/releases/latest/download
fi
dir=${KUMU_INSTALL_DIR:-$HOME/.local/bin}
name=kumu-$target

mkdir -p "$dir" || err "$dir を作れない。KUMU_INSTALL_DIR に書けるフォルダを渡す"
[ ! -d "$dir/kumu" ] || err "$dir/kumu はディレクトリ。KUMU_INSTALL_DIR に別のフォルダを渡す"
# 同じフォルダに落としてから mv で置き換える。動いている kumu があっても壊さない
tmp=$(mktemp "$dir/.kumu.XXXXXX") || err "$dir に書けない。KUMU_INSTALL_DIR に書けるフォルダを渡す"
sums=$(mktemp)
trap 'rm -f "$tmp" "$sums"' EXIT

fetch() { curl -fsSL --retry 3 -o "$2" "$1" || err "$1 を取れない（版 ${version:-latest} にその OS・CPU のバイナリがあるか、https://github.com/mats16/kumu/releases で確かめる）"; }
echo "$base/$name を取る" >&2
fetch "$base/SHA256SUMS" "$sums"
fetch "$base/$name" "$tmp"

want=$(awk -v f="$name" '$2 == f || $2 == "*" f { print $1 }' "$sums")
[ -n "$want" ] || err "SHA256SUMS に $name の行がない"
if command -v sha256sum >/dev/null; then got=$(sha256sum "$tmp" | cut -d' ' -f1)
elif command -v shasum >/dev/null; then got=$(shasum -a 256 "$tmp" | cut -d' ' -f1)
else err "sha256sum か shasum が要る（取ったバイナリを確かめるため）"; fi
[ "$got" = "$want" ] || err "$name の SHA-256 が SHA256SUMS と合わない（${got}、期待は ${want}）。入れずに止めた"

chmod 755 "$tmp"
v=$("$tmp" --version) || err "取った $name が起動しない。入れずに止めた"
[ ! -d "$dir/kumu" ] || err "$dir/kumu はディレクトリ。KUMU_INSTALL_DIR に別のフォルダを渡す"
mv -f "$tmp" "$dir/kumu"
echo "kumu $v を $dir/kumu に入れた" >&2

case ":$PATH:" in
  *":$dir:"*) ;;
  *) echo "$dir が PATH にない。シェルの設定ファイルに次の行を足す: export PATH=\"$dir:\$PATH\"" >&2 ;;
esac

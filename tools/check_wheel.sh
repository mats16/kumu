#!/bin/sh
# wheel のプラットフォームのタグが、中のバイナリの実際の要求を満たしているかを確かめる（sh tools/check_wheel.sh <wheel>）。
# タグは「この環境なら動く」という約束なので、下限を実際より低く書いていたら落とす（docs/release.md）。
set -eu
whl=$1
tag=$(basename "$whl" .whl)
tag=${tag##*-}
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
python3 -m zipfile -e "$whl" "$d"
bin=$(echo "$d"/kumu-*.data/scripts/kumu)
[ -f "$bin" ] || { echo "$whl に kumu がない" >&2; exit 1; }
fail() { echo "$whl: $*" >&2; exit 1; }

case $tag in
  macosx_*)
    load=$(otool -l "$bin") || fail "otool -l に失敗した"
    minos=$(printf '%s\n' "$load" | awk '/LC_BUILD_VERSION/ { f = 1 } f && $1 == "minos" { print $2; exit }')
    want=$(echo "$tag" | sed -E 's/^macosx_([0-9]+)_([0-9]+)_.*/\1.\2/')
    [ "$minos" = "$want" ] || fail "minos は ${minos}（タグは ${want}）"
    links=$(otool -L "$bin") || fail "otool -L に失敗した"
    other=$(printf '%s\n' "$links" | tail -n +2 | awk '{ print $1 }' | grep -v -E '^/(usr/lib|System)/' || true)
    [ -z "$other" ] || fail "/usr/lib・/System の外にリンクしている: $other"
    echo "$tag: minos $minos"
    ;;
  manylinux_*)
    # manylinux の方針が許す共有ライブラリのうち、C の実行時のものだけを許す（libstdc++ などが要るようになったら、その版も比べる）
    dynamic=$(readelf -d "$bin") || fail "readelf に失敗した"
    needed=$(printf '%s\n' "$dynamic" | sed -n 's/.*(NEEDED).*\[\(.*\)\]/\1/p')
    [ -n "$needed" ] || fail "依存する共有ライブラリを確認できない"
    other=$(echo "$needed" | grep -v -x -E 'libc\.so\.6|libm\.so\.6|libpthread\.so\.0|libdl\.so\.2|librt\.so\.1|ld-linux-(x86-64\.so\.2|aarch64\.so\.1)' || true)
    [ -z "$other" ] || fail "manylinux で許さない共有ライブラリを使っている: $other"
    symbols=$(objdump -T "$bin") || fail "objdump に失敗した"
    glibc=$(printf '%s\n' "$symbols" | grep -o 'GLIBC_[0-9][0-9.]*' | sed 's/GLIBC_//' | sort -u -V | tail -n 1)
    [ -n "$glibc" ] || fail "必要な GLIBC の版を確認できない"
    want=$(echo "$tag" | sed -E 's/^manylinux_([0-9]+)_([0-9]+)_.*/\1.\2/')
    [ "$(printf '%s\n%s\n' "$glibc" "$want" | sort -V | tail -n 1)" = "$want" ] || fail "glibc $glibc が要る（タグは ${want}）"
    echo "$tag: glibc ${glibc}、NEEDED $(echo $needed)"
    ;;
  *) fail "知らないタグ $tag" ;;
esac

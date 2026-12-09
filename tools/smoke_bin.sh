#!/bin/sh
# 単体バイナリを、PATH に Node も Bun もない環境で動かす（sh tools/smoke_bin.sh <バイナリ> [版]）。
# 組み込みのテーマ（lint・requests）、wasm（render の resvg・WebP）、書体の埋め込み（html）を通し、大きさと時間を出す。
# 白紙の pptx は Google に上げる new でしか読まないので、ここでは通らない。
set -eu
bin=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
want=${2:-}
root=$(cd "$(dirname "$0")/.." && pwd)
cover=$root/fixtures/samples/cover.json
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
KUMU_HOME=$root/tmp/kumu-home
fonts=${KUMU_FONTS:-$KUMU_HOME/cache/fonts}
bare() { env -i HOME="$HOME" PATH=/usr/bin:/bin KUMU_HOME="$KUMU_HOME" "$@"; }
if bare sh -c 'command -v node || command -v bun' >/dev/null; then echo "注意: /usr/bin か /bin に node か bun がある" >&2; fi

v=$(bare "$bin" --version)
[ -z "$want" ] || [ "$v" = "$want" ] || { echo "版が $v（期待は $want）" >&2; exit 1; }
bare "$bin" skills --out "$d/skills" > /dev/null
[ -s "$d/skills/kumu-slides/SKILL.md" ] && [ -s "$d/skills/kumu-docs/SKILL.md" ] && [ -s "$d/skills/kumu-slides-composers/SKILL.md" ]
bare "$bin" doctor --brief --fonts "$fonts" > /dev/null
bare "$bin" schema > "$d/schema.json"
bare "$bin" lint "$cover" --copyright "Binary smoke" > /dev/null
bare "$bin" requests "$cover" --copyright "Binary smoke" | grep -q "Binary smoke"
start=$(date +%s)
bare "$bin" render "$cover" --copyright "Binary smoke" --size small --fonts "$fonts" --out "$d/render" > /dev/null
end=$(date +%s)
[ -s "$d/render/p-01.webp" ]
bare "$bin" html "$cover" --copyright "Binary smoke" --fonts "$fonts" --out "$d/html" > /dev/null
[ -s "$d/html/index.html" ]
echo "kumu $v: $(wc -c < "$bin" | tr -d ' ') bytes、render 1 ページ $((end - start)) 秒（書体の取得を含む）"

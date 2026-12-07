// Iconify アイコンの URL 生成と react-icons 名のエラー案内。
import { TEXT } from "@kumu/core/brand";
import { KumuError } from "@kumu/core/errors";

/** urllib.parse.quote_plus（安全な字は英数字と _.-~）。 */
const quotePlus = (s: string): string =>
  encodeURIComponent(s)
    .replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase())
    .replace(/%7E/g, "~")
    .replace(/%20/g, "+");

/** SVG の URL を、Slides API が読める PNG の URL にする（wsrv.nl が幅 w px に描く）。 */
export function png(url: string, w = 1024): string {
  return "https://wsrv.nl/?" + [["url", url], ["output", "png"], ["w", String(w)]].map(([k, v]) => `${k}=${quotePlus(v!)}`).join("&");
}

/** Iconify のアイコン（"tabler:database"）の PNG の URL。color（6 桁）は 1 色のセットにだけ効く。 */
export function iconify(name: string, color: string = TEXT, w = 512): string {
  const svg = "https://api.iconify.design/" + name.replace(":", "/") + ".svg";
  return png(`${svg}?color=%23${color}`, w);
}

const REACT_SETS: Record<string, string> = { Tb: "tabler", Si: "simple-icons" };

/** react-icons のアイコン。組めないので、Iconify の名前への書き換え方を返して止める。 */
export function renderIcon(name: string, _color: string): string {
  const set = REACT_SETS[name.slice(0, 2)];
  const guess = set && /^[A-Z0-9]/.test(name.slice(2))
    ? `"${set}:${name.slice(2).replace(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Za-z])(?=[0-9])/g, "-").toLowerCase()}"`
    : '"tabler:database" など';
  throw new KumuError(`react-icons のアイコン（${name}）は組めない。Iconify の名前（${guess}）に書き換え、https://icon-sets.iconify.design/ で同じ図柄か確かめる`);
}

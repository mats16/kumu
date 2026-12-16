// Iconify のアイコンと SVG の画像を、Slides API が読める PNG の URL にする（組む・描く・Google の段が同じ URL を使う）。
import { TEXT } from "./brand.ts";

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

export const isIconifyName = (name: string) => /^[a-z0-9]+(?:-[a-z0-9]+)*:[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name);

export function iconifySvg(name: string, color: string): string {
  return `https://api.iconify.design/${name.replace(":", "/")}.svg?color=%23${color}`;
}

/** Iconify のアイコン（"tabler:database"）の PNG の URL。color（6 桁）は 1 色のセットにだけ効く。 */
export function iconify(name: string, color: string = TEXT, w = 512): string {
  return png(iconifySvg(name, color), w);
}

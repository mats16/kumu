// CLI でも読む書体の処理から JSX を読み込まないように分ける。
export function tr(en: string, ja: string): string {
  return typeof document !== "undefined" && document.documentElement.lang === "en" ? en : ja;
}

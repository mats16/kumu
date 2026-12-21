import { readSlideTheme } from "@kumu/slides-core/css/theme";
import type { VirtualFS } from "@kumu/core/fs";

export const readCss = (path: string, fs: VirtualFS) => readSlideTheme(path, fs).table;

export function cssFixture(input: object): string {
  const declarations: string[] = [];
  for (const [key, value] of Object.entries(input)) {
    if (["apiVersion", "kind", "$schema"].includes(key)) continue;
    if (key === "colors") {
      for (const [role, hex] of Object.entries(value)) declarations.push(`--${role.toLowerCase().replaceAll("_", "-")}: #${hex}`);
    } else if (key === "cornerRadius") declarations.push(`border-radius: ${value}in`);
    else declarations.push(`--${key.replace(/[A-Z]/g, letter => "-" + letter.toLowerCase())}: ${JSON.stringify(value)}`);
  }
  return `:root { ${declarations.join("; ")} }`;
}

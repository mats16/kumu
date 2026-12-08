// react-icons の名前のアイコンを止め、Iconify の名前への書き換え方を示す。
import { KumuError } from "@kumu/core/errors";

const REACT_SETS: Record<string, string> = { Tb: "tabler", Si: "simple-icons" };

/** react-icons のアイコン。組めないので、Iconify の名前への書き換え方を返して止める。 */
export function renderIcon(name: string, _color: string): string {
  const set = REACT_SETS[name.slice(0, 2)];
  const guess = set && /^[A-Z0-9]/.test(name.slice(2))
    ? `"${set}:${name.slice(2).replace(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Za-z])(?=[0-9])/g, "-").toLowerCase()}"`
    : '"tabler:database" など';
  throw new KumuError(`react-icons のアイコン（${name}）は組めない。Iconify の名前（${guess}）に書き換え、https://icon-sets.iconify.design/ で同じ図柄か確かめる`);
}

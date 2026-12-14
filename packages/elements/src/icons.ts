// react-icons の名前のアイコンを止め、Iconify の名前への書き換え方を示す。
import { KumuError } from "@kumu/core/errors";

const REACT_SETS: Record<string, string> = { Tb: "tabler", Si: "simple-icons" };

/** react-icons のアイコン。組めないので、Iconify の名前への書き換え方を返して止める。 */
export function rejectReactIcon(name: string): never {
  const set = REACT_SETS[name.slice(0, 2)];
  const guess = set && /^[A-Z0-9]/.test(name.slice(2))
    ? `"${set}:${name.slice(2).replace(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Za-z])(?=[0-9])/g, "-").toLowerCase()}"`
    : 'e.g. "tabler:database"';
  throw new KumuError(`Unsupported react-icons icon (${name}). Use an Iconify name (${guess}) and verify the icon at https://icon-sets.iconify.design/`);
}

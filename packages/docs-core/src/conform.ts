// 原稿とテンプレートの構造を、Google なしで照合する。
import type { DocumentIR, Run } from "./doc.ts";
import { visibleText } from "./format.ts";
/** H1 ごとの (見出し, 表の見出しの行の並び)。 */
function outline(d: DocumentIR): [string, string[][]][] {
  const secs: [string, string[][]][] = [];
  for (const b of d.blocks) {
    if (b.kind === "heading" && b.level === 1) secs.push([visibleText(b.runs), []]);
    else if (b.kind === "table" && secs.length) secs.at(-1)![1].push(b.rows[0]!.map(visibleText));
  }
  return secs;
}

function* texts(d: DocumentIR): Generator<[boolean, Run[]]> {
  for (const b of d.blocks) {
    if (b.kind === "cover") for (const x of [...b.lines, b.left ?? ""]) yield [false, [[x, {}]]];
    else if ("runs" in b) yield [b.kind === "quote", b.runs];
    else if (b.kind === "list") for (const item of b.items) yield [false, item.runs];
    else if (b.kind === "table") for (const row of b.rows) for (const c of row) yield [false, c];
  }
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const cut = (s: string, n: number) => Array.from(s).slice(0, n).join("");

/** doc.json をテンプレート t と比べる。戻り: [要修正, 要確認]。テンプレートの H1 の節があるか（外すなら doc.json の omit に書く）と順、節の中の表の列（[会社名] などの札は何にでも合う）、
 * 表紙とテーマ、残った書き手への注記（> <担当: …>）とテンプレートの札（リンクでない [ ]）。 */
export function conform(d: DocumentIR, t: DocumentIR): [string[], string[]] {
  const hard: string[] = [], soft: string[] = [], omit = (d.meta.omit as string[] | undefined) || [];
  const ds = outline(d), ts = outline(t);
  const dn = ds.map(([x]) => x), tn = ts.map(([x]) => x);
  for (const [name, heads] of ts) {
    if (!dn.includes(name)) {
      (omit.includes(name) ? soft : hard).push(`Missing template section "${name}"` + (omit.includes(name) ? " (listed in omit in doc.json)" : ". To intentionally omit it, list it in omit in doc.json."));
      continue;
    }
    const mine = Object.fromEntries(ds)[name]!; // 同じ名前の節が 2 つなら、後ろのもの
    for (const h of heads) {
      const pat = h.map((c) => new RegExp("^(?:" + c.split(/\s*\[[^\]]*\]\s*/u).map(esc).join(".+") + ")$", "su")); // 札と、その前後の空白は改行を含む値に合う
      if (!mine.some((x) => x.length === h.length && pat.every((p, k) => p.test(x[k]!)))) hard.push(`Section "${name}" has no table with the template columns (${h.join(", ")})`);
    }
  }
  const common = dn.filter((x) => tn.includes(x));
  if (JSON.stringify(common) !== JSON.stringify(tn.filter((x) => dn.includes(x)))) soft.push("Section order differs from the template: " + common.join(" → "));
  soft.push(...dn.filter((x) => !tn.includes(x)).map((x) => `Section "${x}" is absent from the template`));
  if (t.blocks.some((b) => b.kind === "cover") !== d.blocks.some((b) => b.kind === "cover")) hard.push("The document and template must both include a cover or both omit it");
  if (d.meta.theme !== t.meta.theme) hard.push(`Theme ${d.meta.theme ?? "None"} differs from template theme ${t.meta.theme ?? "None"}`);
  for (const [quote, rs] of texts(d)) {
    const x = visibleText(rs), placeholders = rs.map(([text, style]) => style.link ? "\n" : text).join("");
    if (quote && x.startsWith("<")) hard.push(`Author note left in the document: ${cut(x, 30)}`);
    for (const m of placeholders.matchAll(/\[[^\]\n]{1,30}\](?!\()/gu)) hard.push(`Unreplaced template placeholder ${m[0]} in "${cut(x, 20)}…"`);
  }
  return [hard, soft];
}

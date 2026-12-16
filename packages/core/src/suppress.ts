// 理由付きで lint の warn を抑制する仕組み（Slides・Docs 共通）。
// error の規則と unused-suppress は抑制できない。抑制した指摘は消さず suppressed に残す。
import { KumuError } from "./errors.ts";
import { childOrigin, getOrigin, type SourceOrigin } from "./origin.ts";
import { nearKey, s, validateObject, type SchemaType } from "./schema.ts";

export type Suppression = {
  readonly rule: string;
  readonly reason: string;
  readonly match?: string;
};
export type SuppressionScope = "deck" | "page" | "document";
export type SuppressionEntry = Suppression & {
  readonly scope: SuppressionScope;
  /** 単一ページのとき（1 から）。デッキ・文書全体は 0 または省略 */
  readonly page?: number;
  /** 対象ページの集合（入れ子デッキ・spotlight 継承など複数ページに効くとき） */
  readonly pages?: ReadonlySet<number>;
  /** ページ番号を持たない指摘が所属するデッキのソース位置 */
  readonly ownerOrigin?: SourceOrigin;
  readonly where?: string;
  readonly origin?: SourceOrigin;
};
export type SuppressedDiagnostic<D> = D & {
  readonly reason: string;
  readonly scope: SuppressionScope;
  readonly match?: string;
};
export type RuleInfo = {
  readonly severity: "error" | "warn";
  readonly suppressible?: boolean;
};

const ENTRY_NEED = { rule: s.nonEmptyString("rule ID"), reason: s.nonEmptyString("reason for suppression") };
const ENTRY_OPT = { match: s.nonEmptyString("substring to match") };

/** 抑制できる（warn かつ suppressible !== false）規則 ID の一覧。 */
export function suppressableRules(rules: Readonly<Record<string, RuleInfo>>): string[] {
  return Object.entries(rules).filter(([, r]) => r.severity === "warn" && r.suppressible !== false).map(([id]) => id);
}

/** JSON Schema 用の suppress 配列型。 */
export function suppressType(rules: Readonly<Record<string, RuleInfo>>): SchemaType<Suppression[]> {
  return s.custom<Suppression[]>(
    "suppress",
    '[{"rule": "rule ID", "reason": "reason", "match"?: "substring"}]',
    (v): v is Suppression[] => Array.isArray(v),
    () => ({
      type: "array",
      description: "Suppress lint warnings with a reason. Errors cannot be suppressed. Suppressed findings remain in the suppressed array.",
      items: {
        type: "object",
        required: ["rule", "reason"],
        additionalProperties: false,
        properties: {
          rule: { enum: suppressableRules(rules), description: "Warning rule ID to suppress" },
          reason: { type: "string", minLength: 1, description: "Required justification for the exception" },
          match: { type: "string", minLength: 1, description: "Optional substring to match in message or where" },
        },
      },
    }),
  );
}

/** suppress 配列を検証する。未知の規則・error の規則・空の理由は SourceOrigin 付きの KumuError で止める。 */
export function validateSuppressions(value: unknown, rules: Readonly<Record<string, RuleInfo>>, loc: string, origin?: SourceOrigin): Suppression[] {
  const rootOrigin = origin ?? getOrigin(value);
  if (!Array.isArray(value)) throw new KumuError(`${loc}: Expected an array like [{"rule": "rule ID", "reason": "reason"}]`, rootOrigin);
  const allowed = suppressableRules(rules);
  const out: Suppression[] = [];
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    const at = `${loc}[${i}]`;
    const itemOrigin = getOrigin(item) ?? (rootOrigin ? childOrigin(rootOrigin, i) : undefined);
    const v = validateObject(item, ENTRY_NEED, ENTRY_OPT, { loc: at, origin: itemOrigin });
    const rule = v.rule.trim();
    const ruleOrigin = itemOrigin ? childOrigin(itemOrigin, "rule") : undefined;
    if (!Object.hasOwn(rules, rule)) {
      const leaf = rule.includes("/") ? rule.slice(rule.lastIndexOf("/") + 1) : rule;
      const byLeaf = Object.keys(rules).find((id) => id === leaf || id.endsWith(`/${leaf}`));
      const near = byLeaf ?? nearKey(rule, allowed) ?? nearKey(rule, Object.keys(rules));
      throw new KumuError(`${at}.rule: Unknown rule "${rule}"${near ? ` (did you mean ${near}?)` : ""}. Use a suppressible warning rule ID.`, ruleOrigin);
    }
    const info = rules[rule]!;
    if (info.severity === "error") {
      throw new KumuError(`${at}.rule: Cannot suppress error rule "${rule}". Only warnings can be suppressed. Fix the error.`, ruleOrigin);
    }
    if (info.suppressible === false) {
      throw new KumuError(`${at}.rule: Cannot suppress "${rule}". Remove this entry from suppress and review the finding.`, ruleOrigin);
    }
    out.push({ rule, reason: v.reason.trim(), ...(v.match !== undefined ? { match: v.match.trim() } : {}) });
  }
  return out;
}

type MatchableDiagnostic = {
  readonly rule: string;
  readonly severity: "error" | "warn";
  readonly message: string;
  readonly page?: number;
  readonly sourcePage?: number;
  readonly where?: string;
  readonly origin?: SourceOrigin;
};

function matchesScope(d: MatchableDiagnostic, entry: SuppressionEntry): boolean {
  if (entry.scope === "document") return true;
  // Google 側でページが並べ替え・複製されていても、元ページ（sourcePage）で判定する
  const page = d.sourcePage ?? d.page ?? 0;
  if (entry.scope === "deck") {
    if (entry.pages === undefined || entry.pages.has(page)) return true;
    const owner = entry.ownerOrigin, origin = d.origin;
    return page === 0 && !!owner && !!origin && owner.file === origin.file
      && origin.pointer !== undefined && owner.pointer !== undefined && (origin.pointer === owner.pointer || origin.pointer.startsWith(`${owner.pointer}/`));
  }
  if (entry.pages) return entry.pages.has(page);
  return entry.page !== undefined && entry.page === page;
}

function matchesText(d: MatchableDiagnostic, entry: SuppressionEntry): boolean {
  if (!entry.match) return true;
  return d.message.includes(entry.match) || (d.where?.includes(entry.match) ?? false);
}

/** 指摘に suppress を適用し、残す指摘（未使用 suppress の警告を含む）と抑制した指摘に分けて返す。 */
export function applySuppressions<D extends MatchableDiagnostic>(
  diagnostics: readonly D[],
  entries: readonly SuppressionEntry[],
  opts: {
    /** 今回の点検で実行した規則か（未実行の層の規則は unused-suppress にしない） */
    active?: (rule: string) => boolean;
    /** 未使用の suppress エントリから unused-suppress 指摘を作る */
    makeUnused: (entry: SuppressionEntry) => D;
  },
): { diagnostics: D[]; suppressed: SuppressedDiagnostic<D>[] } {
  if (!entries.length) return { diagnostics: [...diagnostics], suppressed: [] };
  const active: D[] = [];
  const suppressed: SuppressedDiagnostic<D>[] = [];
  const used = new Set<SuppressionEntry>();
  for (const d of diagnostics) {
    if (d.severity === "error") {
      active.push(d);
      continue;
    }
    const hit = entries.find((e) => e.rule === d.rule && matchesScope(d, e) && matchesText(d, e));
    if (hit) {
      used.add(hit);
      suppressed.push({ ...d, reason: hit.reason, scope: hit.scope, ...(hit.match ? { match: hit.match } : {}) });
    } else {
      active.push(d);
    }
  }
  for (const entry of entries) {
    if (!used.has(entry) && (opts.active?.(entry.rule) ?? true)) active.push(opts.makeUnused(entry));
  }
  return { diagnostics: active, suppressed };
}

/** unused-suppress の共通メッセージ。 */
export function unusedSuppressMessage(entry: SuppressionEntry): string {
  const filter = entry.match ? ` (match: "${entry.match}")` : "";
  return `No finding matches suppress rule "${entry.rule}"${filter} (reason: ${entry.reason}). Remove the entry if no longer needed.`;
}

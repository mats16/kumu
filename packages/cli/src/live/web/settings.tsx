import { createContext } from "preact";
import { useContext } from "preact/hooks";
import { tr } from "@kumu/ui";
import type { UiSettings } from "../../config.ts";

export const Settings = createContext<{
  ui: UiSettings;
  saving: boolean;
  save(change: UiSettings, write: () => Promise<unknown>): void;
  language(value: string): void;
}>({ ui: {}, saving: false, save() {}, language() {} });

export function LanguagePicker({ disabled }: { disabled?: boolean }) {
  const { ui, language, saving } = useContext(Settings);
  return <select class="live-language" aria-label={tr("Language", "言語")} value={ui.language} disabled={saving || disabled}
    onKeyDown={(e) => e.stopPropagation()} onChange={(e) => language(e.currentTarget.value)}>
    <option value="en" lang="en">English</option>
    <option value="ja" lang="ja">日本語</option>
  </select>;
}

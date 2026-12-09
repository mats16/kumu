// kumu skills が配るスキル一式（packages/cli/tools/gen_skills.ts で生成）。
// Bun の file の import にして、単体バイナリにも npm の JS にも入る（slides-google/src/assets.ts と同じ）。
import { fileURLToPath } from "node:url";
import skillsBundle from "../assets/skills.bundle" with { type: "file" };

const path = (p: unknown): string => (/^\.\.?\//.test(p as string) ? fileURLToPath(new URL(p as string, import.meta.url)) : (p as string));
export const SKILLS_BUNDLE = path(skillsBundle);

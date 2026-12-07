// kumu-docs のライブラリ入口（Node/Bun）。doc.md を読んで Doc にし（fromMd）、Google Docs に組み（build）、組んだ文書を確かめる（lintDoc・fidelity・conform）。
export { Doc, runs, type Block, type DocOptions, type Run, type RunStyle } from "./doc.ts";
export { fromMd, metaOf, type MdOptions } from "./md.ts";
export { build, builtFonts, bodyHash, exportDoc, fingerprint, newDoc, type BuildOptions, type BuildResult } from "./google.ts";
export { canonDoc, canonJson, compareSkeleton, conform, fidelity, skeleton, textOf } from "./check.ts";
export { lintDoc, RULES, type Diagnostic, type LintOptions, type LintResult } from "./lint.ts";
export { defaultTheme, readDocTheme, resolveDocTheme, themeIndex, themeNamed, STANDARD, type Theme, type ThemeFile } from "./theme.ts";
export { styleReqs, Writer } from "./write.ts";
export { mermaidConfig, mermaidPng, MERMAID_CLI } from "./mermaid.ts";

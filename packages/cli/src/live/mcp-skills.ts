import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { extname } from "node:path";
import { parse } from "yaml";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  ErrorCode, ListResourcesRequestSchema, ListResourceTemplatesRequestSchema, McpError, ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { codePoints } from "@kumu/core/py";
import { z } from "zod";
import { line } from "../workflow/definition.ts";
import { loadWorkflow, workflowsDir } from "../workflow/run.ts";
import type { SkillBundle } from "../skills.ts";

const digest = (data: string | Uint8Array) => "sha256:" + createHash("sha256").update(data).digest("hex");
const mimeTypes: Record<string, string> = {
  ".md": "text/markdown", ".json": "application/json", ".html": "text/html", ".css": "text/css",
  ".js": "text/javascript", ".mjs": "text/javascript", ".ts": "text/plain", ".png": "image/png", ".webp": "image/webp",
};
type Skill = { uri: string; frontmatter: { name: string; description: string }; files: Map<string, Uint8Array> };
const resourceUri = (name: string, path: string) => `skill://kumu/${name}/${path.split("/").map(encodeURIComponent).join("/")}`;
const fileUri = (uri: string) => uri.split("#", 1)[0]!;

function bundledSkills(bundle: SkillBundle): Skill[] {
  return [...bundle.values()].map(({ name, files }) => {
    const text = Buffer.from(files.get("SKILL.md")!).toString("utf8");
    const frontmatter = z.object({ name: z.literal(name), description: z.string().min(1) })
      .parse(parse(text.split("---\n")[1]!));
    return { uri: resourceUri(name, "SKILL.md"), frontmatter, files };
  });
}

// JSON の引用だけでは YAML で禁止された文字が残る。
const yamlString = (value: string) => JSON.stringify(value).replace(/[\x7f-\x9f\ufffe\uffff]/g,
  c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));

function workflows() {
  const dir = workflowsDir();
  let files;
  try { files = readdirSync(dir, { withFileTypes: true }); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") console.warn(`Cannot list workflows in ${dir}: ${e}`);
    return [];
  }
  return files.flatMap(file => {
    const name = /^([a-z0-9]+(?:-[a-z0-9]+)*)\.workflow\.json$/.exec(file.name)?.[1];
    if (!file.isFile() || !name || name.length > 64) return [];
    try {
      const graph = loadWorkflow(name);
      if (!graph.steps.length) return [];
      const description = codePoints(line(graph.name + " — " + graph.description)).slice(0, 1024).join("");
      return [{ uri: `skill://kumu/${name}/SKILL.md`, frontmatter: { name, description }, graph }];
    } catch (e) {
      console.warn(`Skipping workflow ${file.name}: ${e}`);
      return [];
    }
  }).sort((a, b) => a.frontmatter.name.localeCompare(b.frontmatter.name, "en"));
}

function markdown({ frontmatter: { name, description }, graph }: ReturnType<typeof workflows>[number]) {
  return `---
name: ${yamlString(name)}
description: ${yamlString(description)}
---

<!-- Workflow ${digest(JSON.stringify(graph))} -->

Use the kumu MCP tools. Call workflow_validate with name "${name}" and check that the steps fit the request.
For new work, generate a UUID and call workflow_start with name "${name}" and that runId. Reuse it on retries.
For existing work, resume with workflow_status. Follow the saved graph and its goals.
For each ready step, call journal_write_status with runId, step and status "started" before doing the work.
Report "done", "needs_input" or "failed" with the returned attempt and nonempty text describing the result, question or blocker.
Wait for requested decisions. Record chat answers with workflow_decide. Obtain explicit permission before publishing.
`;
}

function resources(skill: Skill) {
  return [...skill.files].map(([path, data]) => ({
    uri: resourceUri(skill.frontmatter.name, path), name: path === "SKILL.md" ? skill.frontmatter.name : `${skill.frontmatter.name}/${path}`,
    ...(path === "SKILL.md" && { description: skill.frontmatter.description }),
    mimeType: mimeTypes[extname(path)] ?? "text/plain", data,
  }));
}

function entry(skill: Skill) {
  return { uri: skill.uri, frontmatter: skill.frontmatter, resources: resources(skill).map(({ uri, data }) => ({
    uri, digest: digest(data), size: data.byteLength,
  })) };
}

export function skillInstructions(bundle: SkillBundle) {
  const uris = [...bundledSkills(bundle), ...workflows()].map(s => s.uri);
  return "Bundled kumu skills and installed workflow skills are available as MCP resources. List resources for descriptions and read the matching SKILL.md before starting the task. Resolve relative links against that skill URI and read references through resources/read, including links to sibling skills. Skill names in workflow goals, such as kumu-core and kumu-slides, refer to skill://kumu/<name>/SKILL.md; no local skill installation or filesystem search is needed.\n" + uris.join("\n");
}

export function registerSkills(server: McpServer["server"], bundle: SkillBundle) {
  const bundled = bundledSkills(bundle);
  const skills = (): Skill[] => [...bundled, ...workflows().flatMap(skill => {
    if (bundle.has(skill.frontmatter.name)) {
      console.warn(`Skipping workflow skill ${skill.frontmatter.name}: name is reserved by a bundled skill. Rename the workflow for skill discovery.`);
      return [];
    }
    return [{ ...skill, files: new Map([["SKILL.md", Buffer.from(markdown(skill))]]) }];
  })];
  const lookup = (uri: string) => {
    const skill = skills().find(s => s.uri === fileUri(uri));
    if (!skill) throw new McpError(ErrorCode.InvalidParams, "Unknown skill URI. List resources to find available skills.");
    return skill;
  };
  server.setRequestHandler(ListResourcesRequestSchema, () => ({
    resources: skills().flatMap(resources).map(({ data, ...resource }) => resource),
  }));
  server.setRequestHandler(ListResourceTemplatesRequestSchema, () => ({ resourceTemplates: [] }));
  server.setRequestHandler(ReadResourceRequestSchema, ({ params: { uri } }) => {
    const resource = skills().flatMap(resources).find(r => r.uri === fileUri(uri));
    if (!resource) throw new McpError(ErrorCode.InvalidParams, "Unknown skill resource URI. List resources to find available files.");
    const { mimeType, data } = resource;
    return { contents: [{ uri, mimeType, ...(mimeType.startsWith("image/")
      ? { blob: Buffer.from(data).toString("base64") } : { text: Buffer.from(data).toString("utf8") }) }] };
  });
  server.setRequestHandler(ListResourcesRequestSchema.extend({ method: z.literal("skills/list") }),
    () => ({ skills: skills().map(entry) }));
  server.setRequestHandler(ReadResourceRequestSchema.extend({ method: z.literal("skills/get") }),
    ({ params }) => ({ skill: entry(lookup(params.uri)) }));
}

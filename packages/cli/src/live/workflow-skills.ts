import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  ErrorCode, ListResourcesRequestSchema, ListResourceTemplatesRequestSchema, McpError, ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { codePoints } from "@kumu/core/py";
import { z } from "zod";
import { line } from "../workflow/definition.ts";
import { loadWorkflow, workflowsDir } from "../workflow/run.ts";

const mimeType = "text/markdown";
const digest = (text: string) => "sha256:" + createHash("sha256").update(text).digest("hex");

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

type Skill = ReturnType<typeof workflows>[number];

function markdown({ frontmatter: { name, description }, graph }: Skill) {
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

function entry(skill: Skill) {
  const text = markdown(skill);
  return { uri: skill.uri, frontmatter: skill.frontmatter, resources: [{ uri: skill.uri, digest: digest(text), size: Buffer.byteLength(text) }] };
}

function lookup(uri: string) {
  const skill = workflows().find(s => s.uri === uri);
  if (!skill) throw new McpError(ErrorCode.InvalidParams, "Unknown workflow skill URI. List resources to find available skills.");
  return skill;
}

export function workflowInstructions() {
  const uris = workflows().map(s => s.uri);
  if (!uris.length) return "";
  return "Workflow skills are available as MCP resources. List resources for descriptions and read the matching SKILL.md before starting the task.\n" + uris.join("\n");
}

export function registerWorkflowSkills(server: McpServer["server"]) {
  server.setRequestHandler(ListResourcesRequestSchema, () => ({
    resources: workflows().map(({ uri, frontmatter }) => ({ uri, ...frontmatter, mimeType })),
  }));
  server.setRequestHandler(ListResourceTemplatesRequestSchema, () => ({ resourceTemplates: [] }));
  server.setRequestHandler(ReadResourceRequestSchema, ({ params: { uri } }) => ({
    contents: [{ uri, mimeType, text: markdown(lookup(uri)) }],
  }));
  server.setRequestHandler(ListResourcesRequestSchema.extend({ method: z.literal("skills/list") }),
    () => ({ skills: workflows().map(entry) }));
  server.setRequestHandler(ReadResourceRequestSchema.extend({ method: z.literal("skills/get") }),
    ({ params }) => ({ skill: entry(lookup(params.uri)) }));
}

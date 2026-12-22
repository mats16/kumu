import { createHash } from "node:crypto";
import { extname } from "node:path";
import { parse } from "yaml";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  ErrorCode, ListResourcesRequestSchema, ListResourceTemplatesRequestSchema, McpError, ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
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
  const uris = bundledSkills(bundle).map(s => s.uri);
  return "Bundled kumu skills are available as MCP resources. List resources for descriptions and read the matching SKILL.md before starting the task. Resolve relative links against that skill URI and read references through resources/read, including links to sibling skills. Skill names, such as kumu-core and kumu-slides, refer to skill://kumu/<name>/SKILL.md; no local skill installation or filesystem search is needed.\n" + uris.join("\n");
}

export function registerSkills(server: McpServer["server"], bundle: SkillBundle) {
  const skills = bundledSkills(bundle);
  const lookup = (uri: string) => {
    const skill = skills.find(s => s.uri === fileUri(uri));
    if (!skill) throw new McpError(ErrorCode.InvalidParams, "Unknown skill URI. List resources to find available skills.");
    return skill;
  };
  server.setRequestHandler(ListResourcesRequestSchema, () => ({
    resources: skills.flatMap(resources).map(({ data, ...resource }) => resource),
  }));
  server.setRequestHandler(ListResourceTemplatesRequestSchema, () => ({ resourceTemplates: [] }));
  server.setRequestHandler(ReadResourceRequestSchema, ({ params: { uri } }) => {
    const resource = skills.flatMap(resources).find(r => r.uri === fileUri(uri));
    if (!resource) throw new McpError(ErrorCode.InvalidParams, "Unknown skill resource URI. List resources to find available files.");
    const { mimeType, data } = resource;
    return { contents: [{ uri, mimeType, ...(mimeType.startsWith("image/")
      ? { blob: Buffer.from(data).toString("base64") } : { text: Buffer.from(data).toString("utf8") }) }] };
  });
  server.setRequestHandler(ListResourcesRequestSchema.extend({ method: z.literal("skills/list") }),
    () => ({ skills: skills.map(entry) }));
  server.setRequestHandler(ReadResourceRequestSchema.extend({ method: z.literal("skills/get") }),
    ({ params }) => ({ skill: entry(lookup(params.uri)) }));
}

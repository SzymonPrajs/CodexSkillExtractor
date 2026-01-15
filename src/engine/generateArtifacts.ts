import path from "node:path";
import fs from "node:fs";
import yaml from "yaml";
import { writeFileAtomic, writeJsonAtomic } from "../shared/fs.js";
import type { Cluster } from "../shared/schema.js";
import type { Engine } from "./types.js";
import { renderPromptFile } from "../shared/promptFiles.js";
import { lintSkillDir } from "./skillLint.js";

export type ConflictStrategy = "skip" | "rename" | "overwrite" | "merge";

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9\-\s]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 60);
}

function validateNameDescription(name: string, description: string): void {
  if (name.length > 100) throw new Error("Skill name exceeds 100 characters");
  if (description.length > 500) throw new Error("Skill description exceeds 500 characters");
  if (name.includes("\n") || description.includes("\n")) {
    throw new Error("Skill name/description must be single-line");
  }
}

function resolveConflictPath(target: string, strategy: ConflictStrategy): string | null {
  if (!fs.existsSync(target)) return target;
  if (strategy === "skip") return null;
  if (strategy === "overwrite" || strategy === "merge") return target;

  const ext = path.extname(target);
  const base = ext ? target.slice(0, -ext.length) : target;
  for (let i = 2; i < 100; i += 1) {
    const candidate = `${base}-v${i}${ext}`;
    if (!fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function stringifyList(items?: string[], fallback = "none"): string {
  const cleaned = (items || []).map((item) => item.trim()).filter(Boolean);
  if (cleaned.length === 0) return fallback;
  return cleaned.map((item) => `- ${item}`).join("\n");
}

function buildEvidenceBlock(cluster: Cluster): string {
  const snippets = cluster.evidence
    .map((e) => e.excerpt?.trim())
    .filter(Boolean)
    .slice(0, 3);
  return snippets.length ? snippets.map((s) => `- ${s}`).join("\n") : "- none";
}

async function renderSkillMarkdownWithCodex(params: {
  engine: Engine;
  cluster: Cluster;
  name: string;
  description: string;
  rubric: string;
}): Promise<string> {
  const prompt = renderPromptFile("generate_skill.md", {
    SKILL_CREATOR_RUBRIC: params.rubric,
    SKILL_NAME: params.name,
    SKILL_DESCRIPTION: params.description,
    SKILL_INTENT: params.cluster.canonical.intent || params.description,
    TRIGGER_HINTS: stringifyList(params.cluster.canonical.triggerHints),
    INPUTS: stringifyList(params.cluster.canonical.inputs),
    OUTPUTS: stringifyList(params.cluster.canonical.outputs),
    LIMITATIONS: stringifyList(params.cluster.canonical.limitations),
    EVIDENCE: buildEvidenceBlock(params.cluster)
  });
  const result = await params.engine.run(prompt);
  return result.text.trim();
}

export function renderPromptMarkdown(cluster: Cluster, name: string, description: string): string {
  const frontMatter = yaml.stringify({ description, "argument-hint": "<ARGS>" }).trim();
  const parts: string[] = [];
  parts.push("---");
  parts.push(frontMatter);
  parts.push("---\n");
  parts.push(`# ${name}`);
  parts.push("");
  parts.push(description);
  parts.push("");
  parts.push("## Prompt");
  parts.push(cluster.canonical.intent || description);
  parts.push("");
  parts.push("Arguments: $ARGUMENTS");
  return parts.join("\n");
}

export async function generateSkill(params: {
  baseDir: string;
  cluster: Cluster;
  name: string;
  description: string;
  conflict: ConflictStrategy;
  includeDirs?: boolean;
  engine: Engine;
  rubric: string;
}): Promise<{ dir?: string; skipped: boolean }> {
  validateNameDescription(params.name, params.description);
  const slug = slugify(params.name);
  const targetDir = path.join(params.baseDir, slug);
  const resolved = resolveConflictPath(targetDir, params.conflict);
  if (!resolved) return { skipped: true };
  fs.mkdirSync(resolved, { recursive: true });
  if (params.includeDirs) {
    fs.mkdirSync(path.join(resolved, "scripts"), { recursive: true });
    fs.mkdirSync(path.join(resolved, "references"), { recursive: true });
    fs.mkdirSync(path.join(resolved, "assets"), { recursive: true });
  }

  const skillPath = path.join(resolved, "SKILL.md");
  if (params.conflict === "merge" && fs.existsSync(skillPath)) {
    throw new Error("Merge conflict strategy is not supported for Codex-generated skills.");
  }
  const markdown = await renderSkillMarkdownWithCodex({
    engine: params.engine,
    cluster: params.cluster,
    name: params.name,
    description: params.description,
    rubric: params.rubric
  });
  writeFileAtomic(skillPath, markdown);

  writeJsonAtomic(path.join(resolved, "codex-skill-extractor.json"), {
    clusterId: params.cluster.clusterId,
    generatedAt: new Date().toISOString(),
    memberCandidateIds: params.cluster.memberCandidateIds,
    sessionCount: params.cluster.stats.sessionCount
  });
  lintSkillDir(resolved);
  return { dir: resolved, skipped: false };
}

export function generatePrompt(params: {
  baseDir: string;
  cluster: Cluster;
  name: string;
  description: string;
  conflict: ConflictStrategy;
}): { path?: string; skipped: boolean } {
  validateNameDescription(params.name, params.description);
  const slug = slugify(params.name);
  const targetPath = path.join(params.baseDir, `${slug}.md`);
  const resolved = resolveConflictPath(targetPath, params.conflict);
  if (!resolved) return { skipped: true };
  if (params.conflict === "merge" && fs.existsSync(resolved)) {
    return { skipped: true };
  }
  const markdown = renderPromptMarkdown(params.cluster, params.name, params.description);
  writeFileAtomic(resolved, markdown);
  return { path: resolved, skipped: false };
}

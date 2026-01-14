import path from "node:path";
import fs from "node:fs";
import yaml from "yaml";
import { writeFileAtomic, writeJsonAtomic } from "../shared/fs.js";
import type { Cluster } from "../shared/schema.js";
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

export function renderSkillMarkdown(cluster: Cluster, name: string, description: string): string {
  const frontMatter = yaml.stringify({ name, description }).trim();
  const parts: string[] = [];
  parts.push("---");
  parts.push(frontMatter);
  parts.push("---\n");
  parts.push(`# ${name}`);
  parts.push("");
  parts.push(description);
  parts.push("");
  parts.push("## Intent");
  parts.push(cluster.canonical.intent || description);
  parts.push("");
  if (cluster.canonical.inputs?.length) {
    parts.push("## Inputs");
    parts.push(cluster.canonical.inputs.map((i) => `- ${i}`).join("\n"));
    parts.push("");
  }
  if (cluster.canonical.outputs?.length) {
    parts.push("## Outputs");
    parts.push(cluster.canonical.outputs.map((o) => `- ${o}`).join("\n"));
    parts.push("");
  }
  if (cluster.canonical.limitations?.length) {
    parts.push("## Limitations");
    parts.push(cluster.canonical.limitations.map((l) => `- ${l}`).join("\n"));
    parts.push("");
  }
  parts.push("## Steps");
  parts.push("1. Review the user request and confirm it matches this skill’s intent.");
  parts.push("2. Follow any repository conventions and run the minimal necessary tools.");
  parts.push("3. Provide a concise, correct output and verify if needed.");
  parts.push("");
  return parts.join("\n");
}

function renderSkillMergeSection(cluster: Cluster): string {
  const parts: string[] = [];
  parts.push("\n## Extractor Addendum");
  parts.push(`- Intent: ${cluster.canonical.intent}`);
  if (cluster.canonical.triggerHints?.length) {
    parts.push(`- Trigger hints: ${cluster.canonical.triggerHints.join(", ")}`);
  }
  if (cluster.evidence[0]?.excerpt) {
    parts.push(`- Example: ${cluster.evidence[0].excerpt}`);
  }
  parts.push("");
  return parts.join("\n");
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

export function generateSkill(params: {
  baseDir: string;
  cluster: Cluster;
  name: string;
  description: string;
  conflict: ConflictStrategy;
  includeDirs?: boolean;
}): { dir?: string; skipped: boolean } {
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
    const existing = fs.readFileSync(skillPath, "utf8");
    const merged = `${existing}${renderSkillMergeSection(params.cluster)}`;
    writeFileAtomic(skillPath, merged);
  } else {
    const markdown = renderSkillMarkdown(params.cluster, params.name, params.description);
    writeFileAtomic(skillPath, markdown);
  }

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

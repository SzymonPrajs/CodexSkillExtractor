import { checkbox, input, select } from "@inquirer/prompts";
import readline from "node:readline";
import type { Cluster } from "../shared/schema.js";

export type ClusterDecision = {
  clusterId: string;
  outputType: "skill" | "prompt" | "skip";
  name: string;
  description: string;
  install: "repo" | "user" | "none";
  mergeInto?: string;
  refineNote?: string;
};

export type SimilarSkill = {
  name: string;
  description: string;
  scope: "repo" | "user";
  path: string;
  score: number;
};

export type SelectionContext = {
  clusters: Cluster[];
  similarSkills?: Record<string, SimilarSkill[]>;
  preselectedIds?: string[];
};

type CancelablePrompt<T> = Promise<T> & { cancel: () => void };

function oneLine(text: string): string {
  return String(text || "").replace(/\s+/g, " ").trim();
}

function truncate(text: string, max: number): string {
  const next = oneLine(text);
  if (next.length <= max) return next;
  return `${next.slice(0, Math.max(0, max - 3))}...`;
}

async function promptWithEscCancel<T>(prompt: CancelablePrompt<T>): Promise<T | null> {
  const onKeypress = (_: string, key: any) => {
    if (key?.name === "escape") prompt.cancel();
  };

  readline.emitKeypressEvents(process.stdin);
  process.stdin.on("keypress", onKeypress);
  try {
    return await prompt;
  } catch (err: any) {
    if (err?.name === "CancelPromptError") return null;
    throw err;
  } finally {
    process.stdin.off("keypress", onKeypress);
  }
}

export async function runInteractiveSelection(clusters: Cluster[]): Promise<ClusterDecision[] | null> {
  return runInteractiveSelectionWithContext({ clusters });
}

export async function runInteractiveSelectionWithContext(context: SelectionContext): Promise<ClusterDecision[] | null> {
  const clusters = context.clusters;
  if (clusters.length === 0) return [];

  const preselected = new Set(context.preselectedIds || []);
  const selectedClusters = clusters.filter((c) => preselected.has(c.clusterId));
  const remainingClusters = clusters.filter((c) => !preselected.has(c.clusterId));

  const selectedIds = await promptWithEscCancel(checkbox<string>({
    message: "Select clusters to act on:",
    instructions: "↑↓ navigate • space select • a all • i invert • esc cancel • ⏎ submit",
    choices: [
      ...(selectedClusters.length
        ? [{ name: "Previously selected", value: "__selected__", disabled: true } as any]
        : []),
      ...selectedClusters.map((c) => ({
        name: `${c.canonical.title} (${c.stats.sessionCount} sessions)`,
        description: truncate(c.canonical.description, 88),
        value: c.clusterId,
        checked: true
      })),
      ...(remainingClusters.length
        ? [{ name: "Other clusters", value: "__other__", disabled: true } as any]
        : []),
      ...remainingClusters.map((c) => ({
        name: `${c.canonical.title} (${c.stats.sessionCount} sessions)`,
        description: truncate(c.canonical.description, 88),
        value: c.clusterId
      }))
    ]
  }));

  if (!selectedIds) return null;
  const validIds = new Set(clusters.map((c) => c.clusterId));
  const filteredIds = (selectedIds as string[]).filter((id) => validIds.has(id));

  const decisions: ClusterDecision[] = [];

  for (const id of filteredIds) {
    const cluster = clusters.find((c) => c.clusterId === id);
    if (!cluster) continue;

    const similar = context.similarSkills?.[cluster.clusterId] || [];

    while (true) {
      // Detail view
      console.log("\n---");
      console.log(`Cluster: ${cluster.canonical.title}`);
      console.log(`Intent: ${cluster.canonical.intent}`);
      console.log(`Description: ${cluster.canonical.description}`);
      if (cluster.evidence[0]) {
        console.log(`Evidence: ${cluster.evidence[0].excerpt}`);
      }
      if (similar.length) {
        console.log("Similar skills:");
        for (const skill of similar.slice(0, 3)) {
          const scoreLabel = `${Math.round(skill.score * 100)}%`;
          console.log(`  - [${skill.scope}] ${skill.name} (${scoreLabel}) — ${truncate(skill.description, 120)}`);
        }
      }
      console.log("---\n");

      const recommendedLabel = cluster.recommendedOutput === "skip"
        ? "Skip (recommended)"
        : `Generate as suggested (${cluster.recommendedOutput})`;

      const action = await promptWithEscCancel(select<"accept" | "change-output" | "refine" | "merge" | "skip" | "cancel">({
        message: `Decision for: ${cluster.canonical.title}`,
        choices: [
          { name: recommendedLabel, value: "accept" },
          { name: "Generate but change output type", value: "change-output" },
          { name: "Generate but refine name/description", value: "refine" },
          { name: "Merge into another cluster", value: "merge" },
          { name: "Skip this cluster", value: "skip" },
          { name: "Cancel review", value: "cancel" }
        ],
        default: "accept"
      }));
      if (action == null || action === "cancel") return null;

      if (action === "merge") {
        const choices = clusters
          .filter((c) => c.clusterId !== cluster.clusterId)
          .map((c) => ({
            name: `${c.canonical.title} (${c.stats.sessionCount} sessions)`,
            value: c.clusterId
          }));
        choices.unshift({ name: "Cancel merge (go back)", value: "" });
        const mergeTarget = await promptWithEscCancel(select<string>({
          message: "Merge into which cluster?",
          choices
        }));
        if (mergeTarget == null) return null;
        if (!mergeTarget) continue;
        decisions.push({
          clusterId: cluster.clusterId,
          outputType: "skip",
          name: cluster.canonical.title,
          description: cluster.canonical.description,
          install: "none",
          mergeInto: mergeTarget
        });
        break;
      }

      if (action === "skip" || (action === "accept" && cluster.recommendedOutput === "skip")) {
        decisions.push({
          clusterId: cluster.clusterId,
          outputType: "skip",
          name: cluster.canonical.title,
          description: cluster.canonical.description,
          install: "none"
        });
        break;
      }

      let outputType: "skill" | "prompt" = cluster.recommendedOutput === "prompt" ? "prompt" : "skill";
      if (action === "change-output") {
        const selectedOutput = await promptWithEscCancel(select<"skill" | "prompt" | "skip">({
          message: `Output type for: ${cluster.canonical.title}`,
          choices: [
            { name: "Skill", value: "skill" },
            { name: "Prompt", value: "prompt" },
            { name: "Skip", value: "skip" }
          ],
          default: cluster.recommendedOutput
        }));
        if (selectedOutput == null) return null;
        if (selectedOutput === "skip") {
          decisions.push({
            clusterId: cluster.clusterId,
            outputType: "skip",
            name: cluster.canonical.title,
            description: cluster.canonical.description,
            install: "none"
          });
          break;
        }
        outputType = selectedOutput;
      }

      let name = cluster.canonical.title;
      let description = cluster.canonical.description;
      let refineNote: string | undefined;

      if (action === "refine" || action === "change-output") {
        const mode = await promptWithEscCancel(select<"use" | "instruction" | "manual">({
          message: "Name/description:",
          choices: [
            { name: "Use suggested", value: "use" },
            { name: "Refine with instruction (LLM)", value: "instruction" },
            { name: "Edit manually", value: "manual" }
          ],
          default: action === "refine" ? "instruction" : "use"
        }));
        if (mode == null) return null;
        if (mode === "instruction") {
          const note = await promptWithEscCancel(input({
            message: "Refinement instruction (e.g., “keep generic; avoid project names”):",
            default: ""
          }));
          if (note == null) return null;
          refineNote = note.trim() || undefined;
        } else if (mode === "manual") {
          const nextName = await promptWithEscCancel(input({
            message: "Name:",
            default: cluster.canonical.title
          }));
          if (nextName == null) return null;
          const nextDesc = await promptWithEscCancel(input({
            message: "Description:",
            default: cluster.canonical.description
          }));
          if (nextDesc == null) return null;
          name = nextName;
          description = nextDesc;
        }
      }

      let install: "repo" | "user" | "none" = "user";
      if (outputType === "skill") {
        const selected = await promptWithEscCancel(select<"repo" | "user" | "none">({
          message: "Install location for skill:",
          choices: [
            { name: "Repo-scoped (.codex/skills)", value: "repo" },
            { name: "User-scoped (~/.codex/skills)", value: "user" },
            { name: "Do not install (generate only)", value: "none" }
          ],
          default: "repo"
        }));
        if (selected == null) return null;
        install = selected;
      } else if (outputType === "prompt") {
        const selected = await promptWithEscCancel(select<"user" | "none">({
          message: "Install prompt to user scope?",
          choices: [
            { name: "Yes (~/.codex/prompts)", value: "user" },
            { name: "No (generate only)", value: "none" }
          ],
          default: "user"
        }));
        if (selected == null) return null;
        install = selected;
      }

      decisions.push({
        clusterId: cluster.clusterId,
        outputType,
        name,
        description,
        install,
        refineNote
      });
      break;
    }
  }

  return decisions;
}

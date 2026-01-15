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
};

type CancelablePrompt<T> = Promise<T> & { cancel: () => void };

function oneLine(text: string): string {
  return String(text || "").replace(/\s+/g, " ").trim();
}

function truncate(text: string, max: number): string {
  const next = oneLine(text);
  if (next.length <= max) return next;
  return `${next.slice(0, Math.max(0, max - 1))}…`;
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
  if (clusters.length === 0) return [];

  const selectedIds = await promptWithEscCancel(checkbox({
    message: "Select clusters to act on:",
    instructions: "↑↓ navigate • space select • a all • i invert • esc cancel • ⏎ submit",
    choices: clusters.map((c) => ({
      name: `${c.canonical.title} (${c.stats.sessionCount} sessions)`,
      description: truncate(c.canonical.description, 88),
      value: c.clusterId
    }))
  }));

  if (!selectedIds) return null;

  const decisions: ClusterDecision[] = [];
  for (const id of selectedIds) {
    const cluster = clusters.find((c) => c.clusterId === id);
    if (!cluster) continue;

    // Detail view
    console.log("\n---");
    console.log(`Cluster: ${cluster.canonical.title}`);
    console.log(`Intent: ${cluster.canonical.intent}`);
    if (cluster.evidence[0]) {
      console.log(`Evidence: ${cluster.evidence[0].excerpt}`);
    }
    console.log("---\n");

    const mergeInto = await promptWithEscCancel(input({
      message: "Merge into another cluster ID (optional):",
      default: ""
    }));
    if (mergeInto == null) return null;

    const outputType = await promptWithEscCancel(select<"skill" | "prompt" | "skip">({
      message: `Output type for: ${cluster.canonical.title}`,
      choices: [
        { name: "Skill", value: "skill" },
        { name: "Prompt", value: "prompt" },
        { name: "Skip", value: "skip" }
      ],
      default: cluster.recommendedOutput
    }));
    if (outputType == null) return null;

    if (outputType === "skip") {
      decisions.push({
        clusterId: cluster.clusterId,
        outputType,
        name: cluster.canonical.title,
        description: cluster.canonical.description,
        install: "none",
        mergeInto: mergeInto.trim() || undefined
      });
      continue;
    }

    const name = await promptWithEscCancel(input({
      message: "Name:",
      default: cluster.canonical.title
    }));
    if (name == null) return null;

    const description = await promptWithEscCancel(input({
      message: "Description:",
      default: cluster.canonical.description
    }));
    if (description == null) return null;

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
      mergeInto: mergeInto.trim() || undefined
    });
  }

  return decisions;
}

import { checkbox, input, select } from "@inquirer/prompts";
import type { Cluster } from "../shared/schema.js";

export type ClusterDecision = {
  clusterId: string;
  outputType: "skill" | "prompt" | "skip";
  name: string;
  description: string;
  install: "repo" | "user" | "none";
  mergeInto?: string;
};

export async function runInteractiveSelection(clusters: Cluster[]): Promise<ClusterDecision[]> {
  if (clusters.length === 0) return [];

  const filter = await input({ message: "Filter clusters (optional):", default: "" });
  const filtered = filter
    ? clusters.filter((c) => c.canonical.title.toLowerCase().includes(filter.toLowerCase()))
    : clusters;

  const selectedIds = await checkbox({
    message: "Select clusters to act on:",
    choices: filtered.map((c) => ({
      name: `${c.canonical.title} (${c.stats.sessionCount} sessions)`,
      value: c.clusterId
    }))
  });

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

    const mergeInto = await input({
      message: "Merge into another cluster ID (optional):",
      default: ""
    });

    const outputType = await select({
      message: `Output type for: ${cluster.canonical.title}`,
      choices: [
        { name: "Skill", value: "skill" },
        { name: "Prompt", value: "prompt" },
        { name: "Skip", value: "skip" }
      ],
      default: cluster.recommendedOutput
    }) as "skill" | "prompt" | "skip";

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

    const name = await input({
      message: "Name:",
      default: cluster.canonical.title
    });

    const description = await input({
      message: "Description:",
      default: cluster.canonical.description
    });

    let install: "repo" | "user" | "none" = "user";
    if (outputType === "skill") {
      install = await select({
        message: "Install location for skill:",
        choices: [
          { name: "Repo-scoped (.codex/skills)", value: "repo" },
          { name: "User-scoped (~/.codex/skills)", value: "user" },
          { name: "Do not install (generate only)", value: "none" }
        ],
        default: "repo"
      });
    } else if (outputType === "prompt") {
      install = await select({
        message: "Install prompt to user scope?",
        choices: [
          { name: "Yes (~/.codex/prompts)", value: "user" },
          { name: "No (generate only)", value: "none" }
        ],
        default: "user"
      });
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

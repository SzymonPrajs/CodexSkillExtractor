import type { Engine } from "./types.js";
import type { Cluster } from "../shared/schema.js";
import { renderPromptFile } from "../shared/promptFiles.js";

export type EvaluationResult = {
  clusterId: string;
  skillName: string;
  prompt: string;
  result: "yes" | "no" | "unknown";
  raw: string;
};

export async function evaluateSkill(engine: Engine, cluster: Cluster, skillName: string): Promise<EvaluationResult> {
  const testPrompt = cluster.canonical.intent || cluster.canonical.description || skillName;
  const prompt = renderPromptFile("evaluate_skill.md", {
    SKILL_NAME: skillName,
    SKILL_DESCRIPTION: cluster.canonical.description || "",
    USER_REQUEST: testPrompt
  });
  const raw = await engine.run(prompt);
  const lower = raw.text.trim().toLowerCase();
  const result = lower.startsWith("y") ? "yes" : lower.startsWith("n") ? "no" : "unknown";
  return { clusterId: cluster.clusterId, skillName, prompt: testPrompt, result, raw: raw.text };
}

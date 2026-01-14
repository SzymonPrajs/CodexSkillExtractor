import type { Engine } from "./types.js";
import type { Cluster } from "../shared/schema.js";

export type EvaluationResult = {
  clusterId: string;
  skillName: string;
  prompt: string;
  result: "yes" | "no" | "unknown";
  raw: string;
};

export async function evaluateSkill(engine: Engine, cluster: Cluster, skillName: string): Promise<EvaluationResult> {
  const testPrompt = cluster.canonical.intent || cluster.canonical.description || skillName;
  const prompt = `You are evaluating a Codex skill.\n\nSkill name: ${skillName}\nSkill description: ${cluster.canonical.description}\n\nUser request: ${testPrompt}\n\nWould this skill be appropriate to trigger? Respond with a single word: yes or no.`;
  const raw = await engine.run(prompt);
  const lower = raw.text.trim().toLowerCase();
  const result = lower.startsWith("y") ? "yes" : lower.startsWith("n") ? "no" : "unknown";
  return { clusterId: cluster.clusterId, skillName, prompt: testPrompt, result, raw: raw.text };
}

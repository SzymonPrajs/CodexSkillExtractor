import fs from "node:fs";
import path from "node:path";
import type { HeuristicCandidate, Cluster } from "../shared/schema.js";

export function scoreCandidate(candidate: HeuristicCandidate): number {
  const s = candidate.signals;
  return (
    s.repeatedLanguageScore +
    s.longBackAndForthScore +
    s.toolHeavyScore +
    s.userTaughtItScore +
    s.successSignalScore
  );
}

export function writeReport(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}

export function summarizeCandidates(candidates: HeuristicCandidate[], max = 10): string[] {
  return candidates
    .sort((a, b) => scoreCandidate(b) - scoreCandidate(a))
    .slice(0, max)
    .map((c) => `${c.titleHint} (score=${scoreCandidate(c)})`);
}

export function summarizeClusters(clusters: Cluster[], max = 10): string[] {
  return clusters
    .sort((a, b) => (b.scores?.value || 0) - (a.scores?.value || 0))
    .slice(0, max)
    .map((c) => {
      const evidence = c.evidence[0]?.excerpt ? ` | example: ${c.evidence[0].excerpt}` : "";
      return `${c.canonical.title} (members=${c.stats.memberCount}, output=${c.recommendedOutput})${evidence}`;
    });
}

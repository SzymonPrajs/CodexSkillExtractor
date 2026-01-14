import type { Cluster, Candidate } from "../shared/schema.js";
import type { Engine } from "../engine/types.js";
import { validateOrThrow } from "../shared/validate.js";
import { CanonicalResultSchema } from "../shared/schema.js";

function normalizeTitle(title: string): string {
  return title.toLowerCase().replace(/\s+/g, " ").trim();
}

export async function refineClusters(
  engine: Engine,
  clusters: Cluster[],
  candidates: Candidate[]
): Promise<Cluster[]> {
  const candidateById = new Map(candidates.map((c) => [c.candidateId, c]));
  const refined: Cluster[] = [];

  for (const cluster of clusters) {
    if (cluster.memberCandidateIds.length < 2) {
      refined.push(cluster);
      continue;
    }

    const memberCandidates = cluster.memberCandidateIds
      .map((id) => candidateById.get(id))
      .filter(Boolean) as Candidate[];

    const pseudoCandidate: Candidate = {
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      candidateId: cluster.clusterId,
      kindHint: cluster.recommendedOutput === "prompt" ? "prompt" : "skill",
      titleHint: cluster.canonical.title,
      evidence: memberCandidates.flatMap((c) => c.evidence).slice(0, 6),
      signals: {
        repeatedLanguageScore: 0,
        longBackAndForthScore: 0,
        toolHeavyScore: 0,
        userTaughtItScore: 0,
        successSignalScore: 0
      }
    };

    try {
      const result = await engine.canonicalize({ candidate: pseudoCandidate });
      validateOrThrow(CanonicalResultSchema, result, "CanonicalResult");
      refined.push({
        ...cluster,
        recommendedOutput: result.classification,
        canonical: {
          title: result.title,
          description: result.description,
          intent: result.intent,
          triggerHints: result.triggerHints,
          inputs: result.inputs,
          outputs: result.outputs,
          limitations: result.limitations
        }
      });
    } catch {
      refined.push(cluster);
    }
  }

  // Merge clusters that end up with identical canonical titles.
  const merged = new Map<string, Cluster>();
  for (const cluster of refined) {
    const key = normalizeTitle(cluster.canonical.title);
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, cluster);
      continue;
    }
    merged.set(key, {
      ...existing,
      memberCandidateIds: Array.from(new Set([...existing.memberCandidateIds, ...cluster.memberCandidateIds])),
      evidence: [...existing.evidence, ...cluster.evidence].slice(0, 5),
      stats: {
        sessionCount: existing.stats.sessionCount + cluster.stats.sessionCount,
        memberCount: existing.stats.memberCount + cluster.stats.memberCount
      }
    });
  }

  return Array.from(merged.values());
}

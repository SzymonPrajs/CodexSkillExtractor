import { sha1 } from "../shared/hash.js";
import type { HeuristicCandidate, Cluster, CanonicalResult } from "../shared/schema.js";

const STOP_WORDS = new Set(["the", "a", "an", "and", "to", "for", "with", "of", "in", "on", "is", "be", "by"]);

function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t && !STOP_WORDS.has(t))
    .slice(0, 6)
    .join(" ");
}

function triggerHintsFromTitle(title: string): string[] {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t && !STOP_WORDS.has(t))
    .slice(0, 4);
}

function embeddingSignature(candidate: HeuristicCandidate): string {
  const text = candidate.evidence.map((e) => e.excerpt).join(" ");
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t && !STOP_WORDS.has(t))
    .slice(0, 20)
    .join(" ");
  return sha1(tokens).slice(0, 8);
}

export function clusterCandidates(
  candidates: HeuristicCandidate[],
  canonicalMap: Map<string, CanonicalResult>,
  opts: { useEmbeddings?: boolean } = {}
): Cluster[] {
  const groups = new Map<string, HeuristicCandidate[]>();

  for (const cand of candidates) {
    const canonical = canonicalMap.get(cand.candidateId);
    const key = opts.useEmbeddings
      ? embeddingSignature(cand)
      : normalizeTitle(canonical?.title || cand.titleHint);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(cand);
  }

  const clusters: Cluster[] = [];
  for (const [key, group] of groups) {
    const primary = group[0]!;
    const canonical = canonicalMap.get(primary.candidateId);
    const classification = canonical?.classification || (primary.kindHint === "prompt" ? "prompt" : "skill");
    const evidence = primary.evidence;
    const sessionIds = new Set(group.flatMap((c) => c.evidence.map((e) => e.sessionId)));
    const clusterId = sha1(`${key}:${group.length}:${Array.from(sessionIds).join("|")}`);
    const triggerHints = canonical?.triggerHints?.length
      ? canonical.triggerHints
      : triggerHintsFromTitle(canonical?.title || primary.titleHint);

    clusters.push({
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      clusterId,
      recommendedOutput: classification,
      canonical: {
        title: canonical?.title || primary.titleHint,
        description: canonical?.description || primary.titleHint,
        intent: canonical?.intent || primary.titleHint,
        triggerHints,
        inputs: canonical?.inputs,
        outputs: canonical?.outputs,
        limitations: canonical?.limitations
      },
      memberCandidateIds: group.map((c) => c.candidateId),
      evidence,
      stats: {
        sessionCount: sessionIds.size,
        memberCount: group.length
      },
      scores: {
        confidence: canonical ? 0.7 : 0.4,
        value: group.length
      }
    });
  }

  return clusters;
}

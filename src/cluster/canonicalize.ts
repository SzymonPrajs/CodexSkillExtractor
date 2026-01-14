import type { Candidate, CanonicalResult, SessionDigest } from "../shared/schema.js";
import type { Engine } from "../engine/types.js";
import { buildCanonicalizationPrompt } from "../engine/prompt.js";

async function retry<T>(fn: () => Promise<T>, attempts = 2): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export async function canonicalizeCandidates(
  engine: Engine,
  candidates: Candidate[],
  digestsBySessionId: Map<string, SessionDigest>,
  maxTokens?: number
): Promise<Map<string, CanonicalResult>> {
  const map = new Map<string, CanonicalResult>();
  let budget = maxTokens && maxTokens > 0 ? maxTokens : Infinity;

  for (const candidate of candidates) {
    const digest = candidate.evidence.length
      ? digestsBySessionId.get(candidate.evidence[0]!.sessionId)
      : undefined;
    const prompt = buildCanonicalizationPrompt(candidate, { digest });
    const estimated = estimateTokens(prompt);
    if (budget < estimated) {
      map.set(candidate.candidateId, {
        classification: "skip",
        title: candidate.titleHint,
        description: candidate.titleHint,
        intent: candidate.titleHint,
        triggerHints: [],
        inputs: [],
        outputs: [],
        limitations: ["token budget reached"]
      });
      continue;
    }
    budget -= estimated;
    try {
      const result = await retry(() => engine.canonicalize({ candidate, digest }), 2);
      map.set(candidate.candidateId, result);
    } catch {
      map.set(candidate.candidateId, {
        classification: "skip",
        title: candidate.titleHint,
        description: candidate.titleHint,
        intent: candidate.titleHint,
        triggerHints: [],
        inputs: [],
        outputs: [],
        limitations: ["canonicalization failed"]
      });
    }
  }

  return map;
}

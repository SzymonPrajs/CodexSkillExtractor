import type { HeuristicCandidate, CanonicalResult, SessionDigest } from "../shared/schema.js";
import type { Engine } from "../engine/types.js";
import { buildCanonicalizationPrompt } from "../engine/prompt.js";

export type CanonicalizeStats = {
  total: number;
  processed: number;
  calls: number;
  skippedBudget: number;
  failed: number;
  estimatedTokensUsed: number;
  budget: number | null;
};

export type CanonicalizeProgress = {
  processed: number;
  total: number;
  calls: number;
  skippedBudget: number;
  failed: number;
  estimatedTokensUsed: number;
  budgetRemaining: number | null;
  lastTitle?: string;
};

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
  candidates: HeuristicCandidate[],
  digestsBySessionId: Map<string, SessionDigest>,
  options?: {
    maxTokens?: number;
    onProgress?: (progress: CanonicalizeProgress) => void;
  }
): Promise<{ map: Map<string, CanonicalResult>; stats: CanonicalizeStats }> {
  const map = new Map<string, CanonicalResult>();
  let budget = options?.maxTokens && options.maxTokens > 0 ? options.maxTokens : Infinity;
  const total = candidates.length;
  let processed = 0;
  let calls = 0;
  let skippedBudget = 0;
  let failed = 0;
  let estimatedTokensUsed = 0;

  for (const candidate of candidates) {
    const digest = candidate.evidence.length
      ? digestsBySessionId.get(candidate.evidence[0]!.sessionId)
      : undefined;
    const prompt = buildCanonicalizationPrompt(candidate, { digest });
    const estimated = estimateTokens(prompt);
    if (budget < estimated) {
      skippedBudget += 1;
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
      processed += 1;
      options?.onProgress?.({
        processed,
        total,
        calls,
        skippedBudget,
        failed,
        estimatedTokensUsed,
        budgetRemaining: Number.isFinite(budget) ? budget : null,
        lastTitle: candidate.titleHint
      });
      continue;
    }
    budget -= estimated;
    estimatedTokensUsed += estimated;
    calls += 1;
    try {
      const result = await retry(() => engine.canonicalize({ candidate, digest }), 2);
      map.set(candidate.candidateId, result.result);
    } catch {
      failed += 1;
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
    processed += 1;
    options?.onProgress?.({
      processed,
      total,
      calls,
      skippedBudget,
      failed,
      estimatedTokensUsed,
      budgetRemaining: Number.isFinite(budget) ? budget : null,
      lastTitle: candidate.titleHint
    });
  }

  return {
    map,
    stats: {
      total,
      processed,
      calls,
      skippedBudget,
      failed,
      estimatedTokensUsed,
      budget: Number.isFinite(budget) ? budget : null
    }
  };
}

import type { SessionDigest } from "./schema.js";

export type TokenTotals = {
  input: number;
  output: number;
  reasoning: number;
  tool: number;
};

export type DigestMetrics = {
  sessions: number;
  items: number;
  userPrompts: number;
  assistantSummaries: number;
  assistantPlans: number;
  toolCalls: number;
  tokens: TokenTotals;
};

export function createDigestMetrics(): DigestMetrics {
  return {
    sessions: 0,
    items: 0,
    userPrompts: 0,
    assistantSummaries: 0,
    assistantPlans: 0,
    toolCalls: 0,
    tokens: {
      input: 0,
      output: 0,
      reasoning: 0,
      tool: 0
    }
  };
}

export function accumulateDigestMetrics(metrics: DigestMetrics, digest: SessionDigest): void {
  metrics.sessions += 1;
  metrics.items += digest.items.length;
  for (const item of digest.items) {
    if (item.kind === "user_prompt") metrics.userPrompts += 1;
    if (item.kind === "assistant_summary") metrics.assistantSummaries += 1;
    if (item.kind === "assistant_plan") metrics.assistantPlans += 1;
    if (item.kind === "tool_call") metrics.toolCalls += 1;
  }
  if (digest.totals) {
    metrics.tokens.input += digest.totals.inputTokens || 0;
    metrics.tokens.output += digest.totals.outputTokens || 0;
    metrics.tokens.reasoning += digest.totals.reasoningTokens || 0;
    metrics.tokens.tool += digest.totals.toolTokens || 0;
  }
}

export function computeDigestMetrics(digests: SessionDigest[]): DigestMetrics {
  const metrics = createDigestMetrics();
  for (const digest of digests) accumulateDigestMetrics(metrics, digest);
  return metrics;
}

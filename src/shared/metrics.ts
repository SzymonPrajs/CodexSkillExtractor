import type { SessionDigest } from "./schema.js";

export type TokenTotals = {
  input: number;
  cachedInput: number;
  output: number;
  reasoning: number;
  tool: number;
  total: number;
};

export type DigestMetrics = {
  sessions: number;
  items: number;
  userMessages: number;
  assistantMessages: number;
  assistantReasoning: number;
  toolCalls: number;
  toolOutputs: number;
  customToolCalls: number;
  customToolOutputs: number;
  images: number;
  inputTextParts: number;
  outputTextParts: number;
  tokens: TokenTotals;
};

export function createDigestMetrics(): DigestMetrics {
  return {
    sessions: 0,
    items: 0,
    userMessages: 0,
    assistantMessages: 0,
    assistantReasoning: 0,
    toolCalls: 0,
    toolOutputs: 0,
    customToolCalls: 0,
    customToolOutputs: 0,
    images: 0,
    inputTextParts: 0,
    outputTextParts: 0,
    tokens: {
      input: 0,
      cachedInput: 0,
      output: 0,
      reasoning: 0,
      tool: 0,
      total: 0
    }
  };
}

function accumulateFromStats(metrics: DigestMetrics, digest: SessionDigest): void {
  const stats = digest.stats;
  if (!stats) return;
  metrics.userMessages += stats.userMessages || 0;
  metrics.assistantMessages += stats.assistantMessages || 0;
  metrics.assistantReasoning += stats.assistantReasoning || 0;
  metrics.toolCalls += stats.toolCalls || 0;
  metrics.toolOutputs += stats.toolOutputs || 0;
  metrics.customToolCalls += stats.customToolCalls || 0;
  metrics.customToolOutputs += stats.customToolOutputs || 0;
  metrics.images += stats.images || 0;
  metrics.inputTextParts += stats.inputTextParts || 0;
  metrics.outputTextParts += stats.outputTextParts || 0;
}

function accumulateFromItems(metrics: DigestMetrics, digest: SessionDigest): void {
  for (const item of digest.items) {
    if (item.kind === "user_prompt") metrics.userMessages += 1;
    if (item.kind === "assistant_summary" || item.kind === "assistant_plan") {
      metrics.assistantMessages += 1;
    }
    if (item.kind === "tool_call") metrics.toolCalls += 1;
  }
}

function computeTotalTokens(totals: NonNullable<SessionDigest["totals"]>): number {
  if (totals.totalTokens != null) return totals.totalTokens;
  const input = totals.inputTokens || 0;
  const output = totals.outputTokens || 0;
  const reasoning = totals.reasoningTokens || 0;
  const tool = totals.toolTokens || 0;
  return input + output + reasoning + tool;
}

export function accumulateDigestMetrics(metrics: DigestMetrics, digest: SessionDigest): void {
  metrics.sessions += 1;
  metrics.items += digest.items.length;
  if (digest.stats) {
    accumulateFromStats(metrics, digest);
  } else {
    accumulateFromItems(metrics, digest);
  }
  if (digest.totals) {
    metrics.tokens.input += digest.totals.inputTokens || 0;
    metrics.tokens.cachedInput += digest.totals.cachedInputTokens || 0;
    metrics.tokens.output += digest.totals.outputTokens || 0;
    metrics.tokens.reasoning += digest.totals.reasoningTokens || 0;
    metrics.tokens.tool += digest.totals.toolTokens || 0;
    metrics.tokens.total += computeTotalTokens(digest.totals);
  }
}

export function computeDigestMetrics(digests: SessionDigest[]): DigestMetrics {
  const metrics = createDigestMetrics();
  for (const digest of digests) accumulateDigestMetrics(metrics, digest);
  return metrics;
}

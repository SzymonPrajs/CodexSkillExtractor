import type { HeuristicCandidate, CanonicalResult, SessionDigest } from "../shared/schema.js";

export type EngineConfig = {
  model: string;
  reasoningEffort: "minimal" | "low" | "medium" | "high" | "xhigh";
  sdkCodexHome?: string;
};

export type CanonicalizeOptions = {
  candidate: HeuristicCandidate;
  digest?: SessionDigest;
};

export type EngineUsage = {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
};

export type RunOptions = {
  outputSchema?: unknown;
};

export type RunResult = {
  text: string;
  usage: EngineUsage | null;
};

export interface Engine {
  run(prompt: string, options?: RunOptions): Promise<RunResult>;
  canonicalize(options: CanonicalizeOptions): Promise<{ result: CanonicalResult; usage: EngineUsage | null }>;
}

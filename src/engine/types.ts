export type EngineConfig = {
  model: string;
  reasoningEffort: "minimal" | "low" | "medium" | "high" | "xhigh";
  sdkCodexHome?: string;
  workingDirectory?: string;
  skipGitRepoCheck?: boolean;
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
}

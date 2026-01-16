import fs from "node:fs";
import { Codex } from "@openai/codex-sdk";
import type { Engine, EngineConfig, EngineUsage, RunOptions, RunResult } from "./types.js";

function extractUsage(usage: any): EngineUsage | null {
  if (!usage) return null;
  const inputTokens = Number(usage.input_tokens ?? 0);
  const cachedInputTokens = Number(usage.cached_input_tokens ?? 0);
  const outputTokens = Number(usage.output_tokens ?? 0);
  if (!Number.isFinite(inputTokens) || !Number.isFinite(cachedInputTokens) || !Number.isFinite(outputTokens)) return null;
  return { inputTokens, cachedInputTokens, outputTokens };
}

export class SdkEngine implements Engine {
  private readonly config: EngineConfig;

  constructor(config: EngineConfig) {
    this.config = config;
  }

  private createThread() {
    const client = new Codex();
    return client.startThread({
      model: this.config.model,
      modelReasoningEffort: this.config.reasoningEffort,
      workingDirectory: this.config.workingDirectory,
      skipGitRepoCheck: this.config.skipGitRepoCheck
    });
  }

  async run(prompt: string, options: RunOptions = {}): Promise<RunResult> {
    const previous = process.env.CODEX_HOME;
    if (this.config.sdkCodexHome) {
      fs.mkdirSync(this.config.sdkCodexHome, { recursive: true });
      process.env.CODEX_HOME = this.config.sdkCodexHome;
    }
    try {
      const thread = this.createThread();
      const result = await thread.run(prompt, { outputSchema: options.outputSchema });
      return {
        text: result.finalResponse,
        usage: extractUsage(result.usage)
      };
    } finally {
      if (previous == null) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = previous;
    }
  }
}

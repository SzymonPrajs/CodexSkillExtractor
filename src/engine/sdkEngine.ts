import type { Engine, EngineConfig, CanonicalizeOptions, EngineUsage, RunOptions, RunResult } from "./types.js";
import { buildCanonicalizationPrompt } from "./prompt.js";
import { CanonicalResultSchema } from "../shared/schema.js";
import { validateOrThrow } from "../shared/validate.js";
import fs from "node:fs";

function extractText(result: any): string {
  if (!result) return "";
  return (
    result.finalResponse ||
    result.output_text ||
    result.output ||
    result.text ||
    result.content ||
    result.message ||
    result?.choices?.[0]?.message?.content ||
    ""
  );
}

function extractUsage(result: any): EngineUsage | null {
  const usage = result?.usage;
  if (!usage) return null;
  const inputTokens = Number(usage.input_tokens ?? usage.inputTokens ?? 0);
  const cachedInputTokens = Number(usage.cached_input_tokens ?? usage.cachedInputTokens ?? 0);
  const outputTokens = Number(usage.output_tokens ?? usage.outputTokens ?? 0);
  if (!Number.isFinite(inputTokens) || !Number.isFinite(cachedInputTokens) || !Number.isFinite(outputTokens)) return null;
  return { inputTokens, cachedInputTokens, outputTokens };
}

function parseJsonSafe(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    const match = text.match(/\{[\s\S]*\}/);
    if (match) {
      return JSON.parse(match[0]);
    }
    throw new Error("Failed to parse JSON from Codex response");
  }
}

export class SdkEngine implements Engine {
  private readonly config: EngineConfig;

  constructor(config: EngineConfig) {
    this.config = config;
  }

  private async createThread() {
    const sdk: any = await import("@openai/codex-sdk");
    const CodexClass = sdk.Codex || sdk.default || sdk;
    const client = new CodexClass();
    if (!client.startThread) return client;
    return client.startThread({
      model: this.config.model,
      modelReasoningEffort: this.config.reasoningEffort
    });
  }

  async run(prompt: string, options: RunOptions = {}): Promise<RunResult> {
    const previous = process.env.CODEX_HOME;
    if (this.config.sdkCodexHome) {
      fs.mkdirSync(this.config.sdkCodexHome, { recursive: true });
      process.env.CODEX_HOME = this.config.sdkCodexHome;
    }
    try {
      const thread: any = await this.createThread();
      const result = await thread.run(prompt, { outputSchema: options.outputSchema });
      return {
        text: extractText(result),
        usage: extractUsage(result)
      };
    } finally {
      if (previous == null) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = previous;
    }
  }

  async canonicalize(options: CanonicalizeOptions) {
    const prompt = buildCanonicalizationPrompt(options.candidate, { digest: options.digest });
    const run = await this.run(prompt, { outputSchema: CanonicalResultSchema });
    const parsed = parseJsonSafe(run.text);
    validateOrThrow(CanonicalResultSchema, parsed, "CanonicalResult");
    return { result: parsed, usage: run.usage };
  }
}

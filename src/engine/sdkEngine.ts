import type { Engine, EngineConfig, CanonicalizeOptions } from "./types.js";
import { buildCanonicalizationPrompt } from "./prompt.js";
import { CanonicalResultSchema } from "../shared/schema.js";
import { validateOrThrow } from "../shared/validate.js";

function extractText(result: any): string {
  if (!result) return "";
  return (
    result.output_text ||
    result.output ||
    result.text ||
    result.content ||
    result.message ||
    result?.choices?.[0]?.message?.content ||
    ""
  );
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

  async run(prompt: string): Promise<string> {
    const sdk: any = await import("@openai/codex-sdk");
    const CodexClass = sdk.Codex || sdk.default || sdk;
    const client = new CodexClass();
    const thread = client.startThread ? client.startThread() : client;
    const result = thread.run
      ? await thread.run(prompt, {
          model: this.config.model,
          reasoningEffort: this.config.reasoningEffort
        })
      : await client.run(prompt, {
          model: this.config.model,
          reasoningEffort: this.config.reasoningEffort
        });
    return extractText(result);
  }

  async canonicalize(options: CanonicalizeOptions) {
    const prompt = buildCanonicalizationPrompt(options.candidate, { digest: options.digest });
    const text = await this.run(prompt);
    const parsed = parseJsonSafe(text);
    validateOrThrow(CanonicalResultSchema, parsed, "CanonicalResult");
    return parsed;
  }
}

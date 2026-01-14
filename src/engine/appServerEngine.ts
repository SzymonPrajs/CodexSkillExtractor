import type { Engine, CanonicalizeOptions, EngineConfig, RunOptions, RunResult } from "./types.js";
import { SdkEngine } from "./sdkEngine.js";

export class AppServerEngine implements Engine {
  private readonly fallback: SdkEngine;
  private warned = false;

  constructor(private readonly config: EngineConfig) {
    this.fallback = new SdkEngine(config);
  }

  private warnOnce() {
    if (this.warned) return;
    this.warned = true;
    // eslint-disable-next-line no-console
    console.warn("app-server engine not implemented; falling back to SDK.");
  }

  async run(prompt: string, options: RunOptions = {}): Promise<RunResult> {
    this.warnOnce();
    return this.fallback.run(prompt, options);
  }

  async canonicalize(options: CanonicalizeOptions) {
    this.warnOnce();
    return this.fallback.canonicalize(options);
  }
}

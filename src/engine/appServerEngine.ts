import type { Engine, CanonicalizeOptions, EngineConfig } from "./types.js";
import type { CanonicalResult } from "../shared/schema.js";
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

  async run(prompt: string): Promise<string> {
    this.warnOnce();
    return this.fallback.run(prompt);
  }

  async canonicalize(options: CanonicalizeOptions): Promise<CanonicalResult> {
    this.warnOnce();
    return this.fallback.canonicalize(options);
  }
}

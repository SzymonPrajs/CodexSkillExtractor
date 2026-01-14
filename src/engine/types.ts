import type { Candidate, CanonicalResult, SessionDigest } from "../shared/schema.js";

export type EngineConfig = {
  model: string;
  reasoningEffort: "low" | "medium" | "high";
};

export type CanonicalizeOptions = {
  candidate: Candidate;
  digest?: SessionDigest;
};

export interface Engine {
  canonicalize(options: CanonicalizeOptions): Promise<CanonicalResult>;
  run(prompt: string): Promise<string>;
}

import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import { sha1 } from "./hash.js";

export type CodexPaths = {
  codexHome: string;
  sessionsDir: string;
  userSkillsDir: string;
  userPromptsDir: string;
};

export type ExtractorPaths = {
  stateDir: string;
  cacheRoot: string;
  reportsRoot: string;
  sdkCodexHome: string;
};

export type ExtractorProfilePaths = ExtractorPaths & {
  profileId: string;
  cacheDir: string;
  reportsDir: string;
};

export function resolveCodexHome(override?: string): string {
  if (override && override.trim()) return path.resolve(override);
  const env = process.env.CODEX_HOME;
  if (env && env.trim()) return path.resolve(env);
  return path.join(os.homedir(), ".codex");
}

export function resolveStateDir(override?: string): string {
  if (override && override.trim()) return path.resolve(override);
  const env = process.env.CODEX_SKILL_EXTRACTOR_HOME;
  if (env && env.trim()) return path.resolve(env);
  return path.join(os.homedir(), ".codex-skill-extractor");
}

export function getCodexPaths(codexHome: string): CodexPaths {
  return {
    codexHome,
    sessionsDir: path.join(codexHome, "sessions"),
    userSkillsDir: path.join(codexHome, "skills"),
    userPromptsDir: path.join(codexHome, "prompts")
  };
}

export function getExtractorPaths(stateDir: string): ExtractorPaths {
  return {
    stateDir,
    cacheRoot: path.join(stateDir, "cache"),
    reportsRoot: path.join(stateDir, "reports"),
    sdkCodexHome: path.join(stateDir, "sdk-codex-home")
  };
}

export function getExtractorProfilePaths(stateDir: string, codexHome: string): ExtractorProfilePaths {
  const base = getExtractorPaths(stateDir);
  const normalized = path.resolve(codexHome);
  const profileId = sha1(normalized).slice(0, 12);
  return {
    ...base,
    profileId,
    cacheDir: path.join(base.cacheRoot, profileId),
    reportsDir: path.join(base.reportsRoot, profileId)
  };
}

export function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

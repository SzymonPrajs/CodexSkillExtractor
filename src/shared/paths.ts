import path from "node:path";
import os from "node:os";
import fs from "node:fs";

export type CodexPaths = {
  codexHome: string;
  sessionsDir: string;
  userSkillsDir: string;
  userPromptsDir: string;
  cacheDir: string;
  reportsDir: string;
};

export function resolveCodexHome(override?: string): string {
  if (override && override.trim()) return path.resolve(override);
  const env = process.env.CODEX_HOME;
  if (env && env.trim()) return path.resolve(env);
  return path.join(os.homedir(), ".codex");
}

export function getCodexPaths(codexHome: string): CodexPaths {
  return {
    codexHome,
    sessionsDir: path.join(codexHome, "sessions"),
    userSkillsDir: path.join(codexHome, "skills"),
    userPromptsDir: path.join(codexHome, "prompts"),
    cacheDir: path.join(codexHome, "skill-extractor", "cache"),
    reportsDir: path.join(codexHome, "skill-extractor", "reports")
  };
}

export function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

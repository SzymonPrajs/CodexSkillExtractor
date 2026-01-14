import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const loaded = new Map<string, string>();
let promptsDir: string | null = null;

function findPromptsDir(): string {
  if (promptsDir) return promptsDir;
  const start = path.dirname(fileURLToPath(import.meta.url));
  let current = start;
  for (let i = 0; i < 8; i += 1) {
    const candidate = path.join(current, "prompts");
    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
      promptsDir = candidate;
      return candidate;
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  throw new Error("Prompts directory not found. Expected a ./prompts folder near the CLI entrypoint.");
}

export function loadPromptFile(fileName: string): string {
  const cached = loaded.get(fileName);
  if (cached != null) return cached;
  const dir = findPromptsDir();
  const filePath = path.join(dir, fileName);
  if (!fs.existsSync(filePath)) throw new Error(`Prompt file not found: ${filePath}`);
  const raw = fs.readFileSync(filePath, "utf8");
  loaded.set(fileName, raw);
  return raw;
}

export function renderTemplate(template: string, vars: Record<string, string>, contextLabel = "template"): string {
  return template.replace(/{{\s*([a-zA-Z0-9_]+)\s*}}/g, (_, key: string) => {
    if (!(key in vars)) throw new Error(`Missing template var "${key}" in ${contextLabel}`);
    return vars[key] ?? "";
  });
}

export function renderPromptFile(fileName: string, vars: Record<string, string>): string {
  const template = loadPromptFile(fileName);
  return renderTemplate(template, vars, fileName);
}


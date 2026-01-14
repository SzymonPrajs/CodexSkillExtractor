import fs from "node:fs";
import path from "node:path";

export function lintSkillDir(skillDir: string): void {
  const stat = fs.lstatSync(skillDir);
  if (stat.isSymbolicLink()) {
    throw new Error(`Skill directory is a symlink: ${skillDir}`);
  }
  const skillPath = path.join(skillDir, "SKILL.md");
  if (!fs.existsSync(skillPath)) {
    throw new Error(`Missing SKILL.md in ${skillDir}`);
  }
  const rawBuffer = fs.readFileSync(skillPath);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const content = decoder.decode(rawBuffer);
  if (!content.startsWith("---")) {
    throw new Error(`SKILL.md missing YAML front matter in ${skillDir}`);
  }
  const parts = content.split("---");
  if (parts.length < 3) {
    throw new Error(`SKILL.md missing closing front matter delimiter in ${skillDir}`);
  }
  const yamlBlock = parts[1] || "";
  if (/\n\s+/.test(yamlBlock)) {
    // multiline YAML values not allowed (simple heuristic)
    throw new Error(`SKILL.md contains multiline YAML values in ${skillDir}`);
  }
  const nameMatch = yamlBlock.match(/\bname:\s*(.+)/);
  const descMatch = yamlBlock.match(/\bdescription:\s*(.+)/);
  const name = nameMatch?.[1];
  const description = descMatch?.[1];
  if (!name || !description) {
    throw new Error(`SKILL.md missing name/description in ${skillDir}`);
  }
  if (name.includes("\n") || description.includes("\n")) {
    throw new Error(`SKILL.md name/description must be single-line in ${skillDir}`);
  }
  if (name.length > 100) {
    throw new Error(`SKILL.md name exceeds 100 chars in ${skillDir}`);
  }
  if (description.length > 500) {
    throw new Error(`SKILL.md description exceeds 500 chars in ${skillDir}`);
  }
}

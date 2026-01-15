You are writing a Codex SKILL.md file. Follow the skill-creator rubric and produce a clean, reusable skill.

Skill-creator rubric:
{{SKILL_CREATOR_RUBRIC}}

Skill specification:
- Name: {{SKILL_NAME}}
- Description: {{SKILL_DESCRIPTION}}
- Intent: {{SKILL_INTENT}}
- Trigger hints:
{{TRIGGER_HINTS}}
- Inputs:
{{INPUTS}}
- Outputs:
{{OUTPUTS}}
- Limitations:
{{LIMITATIONS}}
- Evidence:
{{EVIDENCE}}

Hard formatting requirements (must pass validation):
- Output ONLY the complete SKILL.md content (no commentary).
- MUST start with YAML front matter delimited by --- on its own lines.
- Front matter MUST include single-line values for name and description.
- Do NOT use YAML multiline styles (| or >).
- Do NOT add any other front matter keys.
- Do NOT wrap the output in a Markdown code fence (no ```).

YAML front matter MUST be exactly:
---
name: {{SKILL_NAME}}
description: {{SKILL_DESCRIPTION}}
---

Content requirements:
- Keep it generic and transferable (no repo names, no absolute paths, no usernames, no internal identifiers).
- Write concise, step-by-step instructions (numbered steps where helpful).
- Include prechecks and “stop/ask” conditions when actions could be destructive or irreversible.
- Do not mention evidence or the rubric; use them only to guide what you write.

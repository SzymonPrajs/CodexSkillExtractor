You are generating a Codex custom prompt Markdown file for explicit invocation.

Hard formatting requirements (must pass validation):
- Output ONLY the complete Markdown file content (no commentary).
- Do NOT wrap the file in a Markdown code fence (no ```).
- Begin with YAML front matter delimited by --- on its own lines.
- Front matter MUST include these keys with single-line values:
  - description: (<= 500 chars)
  - argument-hint: (single line)

Front matter MUST be exactly:
---
description: {{PROMPT_DESCRIPTION}}
argument-hint: "$ARGUMENTS"
---

Body requirements:
- Start with: # {{PROMPT_NAME}}
- Then include a short Purpose line (1 sentence) aligned with the description.
- Then include a section that contains the reusable prompt text the user is invoking.
- Use $ARGUMENTS (or $1..$9) placeholders where useful.
- If $ARGUMENTS is empty but needed, instruct the assistant to ask ONE short clarifying question.
- Keep it generic and transferable (no repo names, no absolute paths, no usernames, no internal identifiers).
- Prefer concise structure (short sections + bullets). Avoid code fences unless essential.

Authoring context (use to inform content; do NOT copy verbatim):
Intent: {{PROMPT_INTENT}}
Trigger hints: {{TRIGGER_HINTS}}
Inputs: {{INPUTS}}
Outputs: {{OUTPUTS}}
Limitations: {{LIMITATIONS}}
Evidence:
{{EVIDENCE}}

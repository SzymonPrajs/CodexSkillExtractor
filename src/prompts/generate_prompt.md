You are generating a Codex **custom prompt** Markdown file.

Requirements:
- Output a complete Markdown file with YAML front matter.
- Front matter must include:
  - `description`: single-line, <= 500 chars.
  - `argument-hint`: short hint string (e.g., "<ARGS>" or "$ARGUMENTS").
- The body should be a clear, reusable prompt template the user would invoke explicitly.
- Avoid project-specific names/paths; keep it generic and transferable.
- Prefer concise structure: title, brief purpose, then the prompt text.
- Use `$ARGUMENTS` (or `$1..$9`) placeholders where useful.
- Do NOT include code fences unless essential.
- Do NOT wrap the whole file in a Markdown code fence (no ```).
- Output only the Markdown content (no commentary).

Prompt name: {{PROMPT_NAME}}
Prompt description: {{PROMPT_DESCRIPTION}}
Intent: {{PROMPT_INTENT}}
Trigger hints: {{TRIGGER_HINTS}}
Inputs: {{INPUTS}}
Outputs: {{OUTPUTS}}
Limitations: {{LIMITATIONS}}
Evidence:
{{EVIDENCE}}

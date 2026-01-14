You are helping create reusable Codex skills or prompts.

Candidate:
- kindHint: {{KIND_HINT}}
- titleHint: {{TITLE_HINT}}
- signals: {{SIGNALS_JSON}}

Evidence:
{{EVIDENCE_BLOCK}}

Context (thin digest):
{{DIGEST_WINDOW}}

Return ONLY valid JSON with this shape:
{
  "classification": "skill" | "prompt" | "skip",
  "title": string,
  "description": string,
  "intent": string,
  "triggerHints": string[],
  "inputs": string[],
  "outputs": string[],
  "limitations": string[]
}

If you are unsure, choose "skip". Keep title and description short and discriminative.


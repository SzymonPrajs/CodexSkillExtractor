You are refining a mined candidate for a reusable Codex skill or prompt.

Given the candidate draft and extra context excerpts, improve title/description/intent/triggers and adjust classification if needed.
- Keep it focused and reusable.
- Keep title and description short and discriminative.
- Preserve supportingSessions and add/adjust evidenceQuotes if the context provides better ones.
- If this is not reusable, set classification to "skip".
- Output must include ALL fields defined by the schema. Use empty arrays when none; use needsMoreContext=false when done.
- DO NOT use tools. Output JSON only.

Candidate draft JSON:
{{CANDIDATE_JSON}}

Extra context:
{{CONTEXT}}


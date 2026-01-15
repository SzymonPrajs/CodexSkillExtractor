You are refining a mined candidate for a reusable Codex skill or prompt.

Given the candidate draft and extra context excerpts, improve title/description/intent/triggers and adjust classification if needed.
- Keep it focused and reusable; remove project-specific wording.
- `title` must be **1–3 words** and generic (no repo names, no paths).
- `description` must be one crisp sentence.
- Preserve supportingSessions and add/adjust evidenceQuotes if the context provides better ones.
- If this is not reusable, set classification to "skip".
- Set `needsMoreContext=false` unless you still cannot decide after reading the provided context; otherwise include specific `requestId`s in `contextRequests`.
- Output must include ALL fields defined by the schema. Use empty arrays when none.
- DO NOT use tools. Output JSON only.

Candidate draft JSON:
{{CANDIDATE_JSON}}

Extra context:
{{CONTEXT}}

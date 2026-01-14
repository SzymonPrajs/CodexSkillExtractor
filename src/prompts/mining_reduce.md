You are consolidating mined candidates into deduped clusters for Codex skills/prompts.

Task:
- Merge duplicates across candidates.
- Split overly broad candidates if they contain multiple distinct intents.
- Output clusters with canonical summaries and memberCandidateIds.
- recommendedOutput should match the canonical classification (skill|prompt|skip).
- Output must include ALL fields defined by the schema. Use empty arrays when none.
- DO NOT use tools. Output JSON only.

Candidates JSON:
{{CANDIDATES_JSON}}


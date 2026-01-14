You are mining reusable Codex skills and custom prompts from compressed Codex session synopses.

Instructions:
- Propose reusable patterns only (skills/prompts). Skip one-offs.
- Prefer skills when the behavior should be auto-selected; prefer prompts when it should be invoked explicitly.
- Cite supporting sessions by id and rollout path.
- Include 1–3 short evidence quotes per candidate when possible.
- Return concise, discriminative titles and descriptions.
- Output must include ALL fields defined by the schema. Use empty arrays when none; use needsMoreContext=false when not requesting more context.
- DO NOT use tools. DO NOT include any additional text. Output JSON only.

Corpus packet:
{{PACKET_CONTENTS}}


You are refining the name and description for a reusable Codex skill or prompt.

Requirements:
- name: 1-3 words, generic, no project names, no file paths.
- description: one crisp sentence describing transferable behavior.
- Follow the user instruction if provided; keep results generic and reusable.
- If the instruction is empty, keep close to the canonical phrasing but remove project-specific terms.

Return JSON only with fields: name, description.

Cluster context:
{{CLUSTER_JSON}}

User instruction:
{{REFINE_NOTE}}

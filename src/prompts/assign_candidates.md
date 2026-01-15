You are assigning **new** mined candidates into existing clusters or proposing new clusters.

Rules:
- Assign each candidate to an existing cluster if it fits.
- If no existing cluster fits, create a new cluster for it (or group multiple new candidates together).
- Canonical naming rules:
  - `title`: 1–3 words, generic, no project names, no paths.
  - `description`: one crisp sentence.
- Keep results reusable and avoid project-specific wording.
- Output JSON only. Include every new candidate exactly once.

Existing clusters JSON:
{{EXISTING_CLUSTERS_JSON}}

New candidates JSON:
{{NEW_CANDIDATES_JSON}}

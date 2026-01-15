You are mining **transferable** Codex skills and custom prompts from a corpus packet of many **user requests**.

Each request block includes:
- a stable `requestId` (format: `<sessionId>:<n>`)
- `sessionId`, date, rollout path
- the user message (the "request")
- a minimal tool trace (tool name + command/summary, no tool outputs)

Your job:
- Propose **only reusable patterns** (skills/prompts). Skip one-offs and project-specific fixes.
- Focus on things that improve future work across many repos/tasks: workflows, checklists, tool-driven routines, review/triage procedures, repeatable refactors.
- Tool usage can be a strong signal (e.g. consistent terminal workflows). Apply-patch hunks are intentionally not present; do not depend on them.

Skill vs prompt:
- `skill`: a reusable workflow Codex should **implicitly** invoke when the description matches. Good for multi-step routines, tool usage, or shareable workflows.
- `prompt`: a reusable template the user will **explicitly invoke** as a slash command. Good for repeatable instructions/checklists where explicit invocation is expected.
- `skip`: anything too specific, too vague, or not procedural.
- If it should be shareable or implicitly triggered, prefer `skill`. If it’s an explicit template/checklist, prefer `prompt`.

Hard constraints (important):
- `title`: **1–3 words**, as short as possible, no project names, no paths.
- `description`: one crisp sentence; must be understandable without knowing the original repo.
- Do **not** include usernames, workdirs, repo names, absolute paths, or internal identifiers in `title`/`description`/`intent`.
- Prefer **few, high-quality** candidates over many mediocre ones (aim ≤ 8).

Evidence:
- Use `supportingSessions` to cite where this came from.
- Include 1–3 **short** `evidenceQuotes` per supporting session (from the user request text and/or tool trace lines).

Context requests (only when necessary):
- If the request text is ambiguous and you truly need outcomes/tool sequences, set `needsMoreContext=true`.
- Then add `contextRequests` with the specific `requestId`(s) you want expanded, and a short reason in `request`.
- Otherwise set `needsMoreContext=false` and `contextRequests=[]`.

Output rules:
- Output JSON only. No markdown. No commentary.
- Output must include ALL fields defined by the schema. Use empty arrays when none.

Corpus packet:
{{PACKET_CONTENTS}}

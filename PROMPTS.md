# CodexSkillExtractor — Prompt Catalog

This document is intentionally self-contained: it explains what the CodexSkillExtractor project does, how it uses its internal prompt templates, and it embeds the full text of each prompt template (verbatim).

## What this project is

CodexSkillExtractor is a CLI that turns your historical Codex sessions into reusable:

- **Skills**: implicit workflows that Codex auto-invokes when a user request matches the skill’s *name/description*.
- **Custom prompts**: explicit, user-invoked prompt templates (e.g., a slash command) stored as Markdown files in Codex’s prompts directory.

The core idea is “distillation”: you already solved many problems while using Codex; this tool mines those sessions for **repeatable, transferable patterns** and converts them into stable artifacts you can reuse across repos and tasks.

## What it reads and what it sends to the model (privacy model)

Inputs come from **local** Codex session logs (rollout JSONL files) under the user’s Codex home (typically `~/.codex/sessions/...`). The tool then builds compressed summaries and sends only the minimum useful context to the model:

- **Default mining input** is a *corpus packet* containing many user requests plus a minimal, sanitized tool trace (tool name + a short command/summary; no tool outputs).
- **Optional deep-dive refinement** sends a bounded excerpt window around a specific user request (still summarized, sanitized, and truncated).

The prompts themselves enforce transferability (“no repo names, no absolute paths, no usernames”), and the preprocessing pipeline supports redaction, but the best guarantee is still: **treat anything you send to Codex as potentially shareable text** and configure ignore/redaction rules accordingly.

## How the pipeline works (and where the prompts fit)

At a high level:

1. **Scan sessions**: find session rollouts and build a manifest.
2. **Parse + summarize**: convert raw transcripts into:
   - a **SessionDigest** (thin indexed representation: user messages, assistant summaries/plans, and tool calls), and
   - a **SessionSynopsis** (compressed “mining-friendly” representation).
3. **Packetize**: group many extracted user requests into “corpus packets” (Markdown or JSON) sized to a target token budget.
4. **Mine candidates** (LLM, JSON schema output):
   - `mining_map.md` proposes candidate “skills/prompts” for each packet.
   - `mining_refine.md` optionally refines any candidate that requested more context.
5. **Consolidate clusters** (LLM, JSON schema output):
   - `mining_reduce.md` dedupes/splits and outputs canonical clusters.
6. **Review decisions** (human-in-the-loop):
   - You choose which clusters become skills vs prompts vs skip, optionally add “refine note” instructions, and optionally merge clusters.
7. **(Optional) Refine cluster name/description** (LLM, JSON schema output):
   - `refine_cluster.md` applies your refine note to produce a better name + description.
8. **Generate artifacts** (LLM, Markdown output):
   - `generate_skill.md` writes a complete `SKILL.md` (skills).
   - `generate_prompt.md` writes a complete prompt Markdown file with YAML front matter (custom prompts).
9. **(Optional) Evaluate skills** (LLM, yes/no output):
   - `evaluate_skill.md` answers whether a generated skill *should* trigger for a representative request.

Important implementation detail: prompt templates live in `src/prompts/` (source) and are also present in `dist/prompts/` (built output). At runtime, the CLI searches for a nearby `prompts/` directory and loads templates from there. In dev mode this resolves to `src/prompts/`; in a built run it resolves to `dist/prompts/`.

## What it outputs (and where)

The tool produces two kinds of Codex artifacts:

- **Skills**: a directory containing `SKILL.md` (plus optional `scripts/`, `references/`, `assets/` if you choose to include them).
  - User-scoped skills typically end up under `~/.codex/skills/<skill-name>/SKILL.md`.
  - Repo-scoped skills typically end up under `.codex/skills/<skill-name>/SKILL.md` (inside a repo).
- **Custom prompts**: Markdown files written to `~/.codex/prompts/<prompt-name>.md`.

It also writes cache + reports (by default under `~/.codex-skill-extractor/`) so mining/clustering steps can be resumed without reprocessing everything.

## How Codex consumes the outputs (why the prompts are shaped this way)

Codex treats **skills** and **custom prompts** differently, and the internal prompt templates reflect that:

- A **skill** is meant to be triggered *implicitly*. The critical part for triggering is the skill’s metadata (YAML front matter `name` and `description`). The body instructions are intended for a Codex instance that has already decided to use the skill.
- A **custom prompt** is meant to be invoked *explicitly* by a user. It should read like a reusable checklist/template the user opts into, often parameterized via `$ARGUMENTS` placeholders.

That’s why the mining and clustering steps are careful about `skill` vs `prompt`, and why naming/description constraints are strict: short, generic metadata improves both reuse and future triggering behavior.

## Key terminology (needed to review/improve prompts)

- **User request**: a single user message to Codex (not an entire conversation).
- **Tool trace**: a compact list of tool calls following a request (tool name + command/summary only; no outputs).
- **Corpus packet**: a file-like string containing many user requests. It is the main input to `mining_map.md`.
- **Candidate**: one proposed reusable pattern mined from a packet. It is classified as `skill`, `prompt`, or `skip`.
- **Cluster**: a deduped group of similar candidates with a single canonical summary (title/description/intent/etc.).
- **Transferable**: reusable across repos/tasks; no project names, no absolute paths, no usernames; phrased generically.
- **Title/name constraints**: most prompts enforce `title`/`name` = 1–3 words and `description` = one crisp sentence, to keep artifacts short and broadly applicable.

## How templating works

This repository uses a small set of LLM prompt templates stored as Markdown files in `src/prompts/` (and copied to `dist/prompts/` for the built CLI). At runtime they are loaded and rendered by `src/shared/promptFiles.ts` via `renderPromptFile(fileName, vars)`, which replaces `{{VARS}}` placeholders with concrete values.

- Placeholder format: `{{VARNAME}}` where `VARNAME` matches `[a-zA-Z0-9_]+`.
- Rendering is strict: missing variables throw at runtime.
- Templates are plain text; they are not “prompt DSLs” or YAML—just Markdown files used as string templates.

### How variables are typically formatted

Many template variables are pre-formatted strings (not raw arrays), so the model sees human-readable structures:

- `*_JSON` variables are `JSON.stringify(..., null, 2)` and should be treated as authoritative input data.
- `TRIGGER_HINTS`, `INPUTS`, `OUTPUTS`, `LIMITATIONS` are formatted as Markdown-style bullet lists (or the literal word `none` when empty).
- `EVIDENCE` is formatted as a short bullet list of excerpts (or `- none` when empty).

## Common conventions across prompts

Most prompts enforce “transferable” outputs:

- Avoid project-specific names/paths/usernames/internal identifiers in any generated `title`/`description`/`intent`.
- Keep names short:
  - `title`/`name`: 1–3 words, generic.
  - `description`: one crisp sentence.
- For mining/clustering/assignment steps, output is **JSON only** (several calls are schema-validated via `outputSchema`).

## Output contracts and validation (why strictness matters)

Several prompts are run with an explicit JSON schema (`outputSchema`) and the results are validated. When improving prompts, keep these constraints in mind:

- **JSON-only prompts must emit valid JSON**. The implementation tries a small “best effort” recovery (extracting the first `{...}` block), but it’s intentionally strict.
- **All fields must be present** for schema-based prompts. In particular, the mining prompts use a schema where fields that are “optional” in the internal model are still required in the LLM output (typically as empty arrays / `false`), because JSON-schema constrained decoding expects all properties to be required.
- **No extra properties**: schemas typically use `additionalProperties: false`, so unexpected keys will fail validation.
- **Skill and prompt generation have non-schema validation too**:
  - Generated `SKILL.md` is linted for YAML front matter with single-line `name` and `description` and length limits.
  - Generated custom prompt Markdown is validated for required YAML front matter keys (including `description` and `argument-hint`) with single-line constraints.

When reviewing prompt templates, always ask: “If the model follows these instructions literally, will the output still satisfy the parser/validator?”

### Corpus packet input format (what `mining_map.md` receives)

The mining step operates over “corpus packets” that contain many independent user requests.

When packet format is **Markdown** (`--packet-format md`), each request block looks like:

```md
## Request <sessionId>:<n>
- Request: <sessionId>:<n>
- Session: <sessionId>
- Date: YYYY-MM-DD
- Rollout: ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl
- Tools:
  - <tool>: <command-or-summary>
  - <tool>: <command-or-summary>
- Redactions: <optional redaction tags>

### User request
<the user’s message text>
```

When packet format is **JSON** (`--packet-format json`), the packet is a single JSON object:

```json
{
  "schemaVersion": 1,
  "requests": [
    {
      "requestId": "…",
      "sessionId": "…",
      "date": "YYYY-MM-DD",
      "rolloutPath": "~/.codex/…",
      "user": "…",
      "toolCalls": [
        { "tool": "…", "command": "…", "summary": "…" }
      ]
    }
  ]
}
```

The prompts assume each request has a stable `requestId` in the format `<sessionId>:<n>`.

### Candidate mining output schema (used by `mining_map.md` and `mining_refine.md`)

Mining produces *candidates*. Candidates are converted into internal `Candidate` objects and cached. The candidate ID is computed from a normalized key derived from `classification`, `title`, and `intent`, so changing those fields can change identity and downstream clustering behavior.

Top-level output from `mining_map.md` is:

```json
{
  "candidates": [ /* CandidateDraft[] */ ]
}
```

Each `CandidateDraft` must include **all** of the following keys (arrays can be empty):

```json
{
  "classification": "skill | prompt | skip",
  "title": "string",
  "description": "string",
  "intent": "string",
  "triggerHints": ["string"],
  "inputs": ["string"],
  "outputs": ["string"],
  "limitations": ["string"],
  "supportingSessions": [
    {
      "sessionId": "string",
      "rolloutPath": "string",
      "evidenceQuotes": ["string"]
    }
  ],
  "needsMoreContext": false,
  "contextRequests": []
}
```

Notes:

- `supportingSessions` must be non-empty (`minItems: 1`).
- If `needsMoreContext` is `false`, `contextRequests` should be `[]`.
- Keep `evidenceQuotes` short; they are meant to justify the candidate and aid review.

If `needsMoreContext` is `true`, `contextRequests` must name the specific `requestId` windows to expand:

```json
{
  "needsMoreContext": true,
  "contextRequests": [
    {
      "requestId": "sessionId:n",
      "sessionId": "string",
      "request": "string"
    }
  ]
}
```

### Deep-dive refinement context format (what `mining_refine.md` receives)

If a candidate sets `needsMoreContext=true`, the tool builds a bounded window around the requested `requestId` from the local `SessionDigest` and passes it to `mining_refine.md` as `{{CONTEXT}}`. The excerpt includes (when available):

- previous user message (truncated),
- previous assistant outcome summary/plan (truncated),
- the target user message (truncated),
- a summarized list of tool calls (sanitized),
- a summarized assistant outcome (first/last, truncated).

This is designed to help decide whether the candidate is truly reusable and to improve `title`/`description`/`intent` without dumping full transcripts.

### Clustering (reduce) output schema (used by `mining_reduce.md`)

The reduce step only receives **non-skip** candidates and outputs canonical clusters:

```json
{
  "clusters": [
    {
      "recommendedOutput": "skill | prompt | skip",
      "canonical": {
        "title": "string",
        "description": "string",
        "intent": "string",
        "triggerHints": ["string"],
        "inputs": ["string"],
        "outputs": ["string"],
        "limitations": ["string"]
      },
      "memberCandidateIds": ["string"]
    }
  ]
}
```

Notes:

- `memberCandidateIds` must be non-empty (`minItems: 1`).
- Canonical naming constraints (`title` 1–3 words; `description` 1 sentence) are enforced by the prompt, not by code.

### Incremental assignment output schema (used by `assign_candidates.md`)

When new candidates are mined, the CLI can ask the model to assign them into existing clusters instead of re-running a full reduce. The required output shape is:

```json
{
  "assign": [
    { "candidateId": "string", "clusterId": "string" }
  ],
  "newClusters": [
    {
      "recommendedOutput": "skill | prompt | skip",
      "canonical": {
        "title": "string",
        "description": "string",
        "intent": "string",
        "triggerHints": ["string"],
        "inputs": ["string"],
        "outputs": ["string"],
        "limitations": ["string"]
      },
      "memberCandidateIds": ["string"]
    }
  ]
}
```

Constraint: every *new* candidate must appear **exactly once** either in `assign` or in one of the `newClusters[*].memberCandidateIds`.

### Cluster name/description refinement output schema (used by `refine_cluster.md`)

`refine_cluster.md` is intentionally narrow: it only returns a short name and description.

```json
{ "name": "string", "description": "string" }
```

### Skill generation validation (output of `generate_skill.md`)

The skill generator produces a complete `SKILL.md` file which is linted with these key requirements:

- Must start with YAML front matter delimited by `---`.
- Front matter must include **single-line** `name:` and `description:` values.
- Multiline YAML values are rejected (simple heuristic).
- `name` length ≤ 100 characters.
- `description` length ≤ 500 characters.

These constraints are why `generate_skill.md` strongly discourages extra commentary and should discourage YAML styles like `|` or `>`.

### Custom prompt generation validation (output of `generate_prompt.md`)

The custom prompt generator must output a complete Markdown file with YAML front matter:

- Required front matter keys:
  - `description`: single line, length ≤ 500 characters
  - `argument-hint`: single line

### Evaluation output (output of `evaluate_skill.md`)

This prompt is parsed very loosely: it should output a single word, `yes` or `no`.

## How to improve these prompts (practical guidance)

When iterating on the templates in `src/prompts/`, the highest-leverage improvements tend to be:

- **Tighten the output contract**: restate required fields and give a minimal example shape (without overfitting content).
- **Reduce ambiguity**: clarify what counts as “transferable” vs “project-specific”, and when to choose `skill` vs `prompt`.
- **Control verbosity**: explicitly cap candidate counts (already done in mining) and discourage long prose in `intent`/lists.
- **Prevent common schema failures**:
  - remind the model to include empty arrays when none,
  - require JSON-only output (no markdown, no preambles, no trailing commentary),
  - ensure the correct top-level keys (`candidates`, `clusters`, `assign`, etc.).
- **Avoid leakage**: reinforce the “no repo names, no absolute paths, no usernames” rule, especially in `title`/`description`/`intent`.
- **Make evidence usable**: encourage short, high-signal evidence quotes that are clearly linked to the candidate’s intent.

If you change a prompt, re-run a small end-to-end extraction (or at least the relevant stage) and inspect:

- schema validation rate (how often does parsing/validation fail?),
- candidate quality (are titles generic? are there too many `skip`s?),
- cluster quality (dedupe accuracy; over-broad vs over-split clusters),
- downstream artifact linting (YAML front matter constraints).

### Suggested iteration workflow (for prompt tuning)

1. Pick a small, representative slice of sessions (e.g., a narrow date range) to keep runs fast and results comparable.
2. Run the pipeline once to establish a baseline (capture: number of candidates, number of clusters, error rate, and a few representative outputs).
3. Edit exactly one prompt template in `src/prompts/` at a time.
4. Re-run only the minimum stage needed:
   - mining changes → re-run mining and clustering,
   - generation changes → re-run artifact generation on existing clusters.
5. Compare outcomes qualitatively (transferability, naming quality) and mechanically (schema/lint pass rate).

## Prompt-specific tuning notes (common issues + what to adjust)

These are the most common ways the model can “fail” each prompt (either structurally or semantically), and what to tweak when that happens.

### mining_map.md

- **Too many low-quality candidates**: tighten the “aim ≤ 8” rule, add stronger guidance to prefer higher-value multi-step workflows, and discourage near-duplicates.
- **Candidates are too project-specific**: reinforce that repo names, internal identifiers, absolute paths, and usernames must be removed from `title`/`description`/`intent`.
- **Weak evidence**: remind the model that `evidenceQuotes` should be short and directly support the candidate; prefer tool-trace lines or user phrasing that shows the repeatable pattern.
- **Overusing `needsMoreContext`**: clarify it should be `true` only when classification/intent cannot be decided from the request + tool trace; otherwise keep it `false` to avoid extra calls.
- **Skill vs prompt confusion**: add a sharper heuristic (e.g., “implicit + multi-step/tool-driven → skill; explicit checklist/template → prompt”).

### mining_refine.md

- **Refinement drifts away from the source**: explicitly tell it to preserve the underlying intent and only generalize/remove project-specific terms.
- **Loses evidence or changes sessions**: reinforce “preserve supportingSessions” and only adjust `evidenceQuotes` if better quotes exist in the provided context.
- **Still asks for more context**: reinforce the goal is to decide; keep `needsMoreContext=false` unless it truly cannot.

### mining_reduce.md

- **Over-merged clusters** (distinct intents combined): add guidance to split when triggers/inputs/outputs differ materially, even if titles look similar.
- **Over-split clusters** (duplicates not merged): strengthen dedupe instruction and explicitly mention merging paraphrases with the same intent.
- **Wrong `recommendedOutput`**: remind it `recommendedOutput` must match the canonical classification.

### assign_candidates.md

- **Invalid/incomplete assignment**: emphasize the “each new candidate exactly once” constraint (no omissions, no duplicates).
- **Creates new clusters too eagerly**: encourage reuse of existing clusters when intent matches, even if wording differs.

### refine_cluster.md

- **Returns extra fields or prose**: reinforce JSON-only with exactly `{ name, description }`.
- **Name too long or specific**: reinforce 1–3 words and no project terms.

### generate_skill.md

- **Invalid YAML front matter**: reinforce single-line `name`/`description`, avoid YAML multiline styles (`|`, `>`) and avoid additional front matter keys.
- **Too verbose**: explicitly request concise, step-based instructions and avoid long explanations.
- **Not reusable**: reinforce no repo names/paths/usernames and no environment-specific assumptions.

### generate_prompt.md

- **Missing front matter keys**: reinforce that `description` and `argument-hint` must be present and single-line.
- **Not actually a template**: reinforce use of `$ARGUMENTS` and a clear “how to invoke” shape.
- **Overly long**: encourage short sections and avoid unnecessary code fences.

### evaluate_skill.md

- **Returns anything other than `yes`/`no`**: tighten language to “single word only” and consider adding “no punctuation”.


## Where each prompt fits in the pipeline

- **Mining (map/refine/reduce)**: `mining_map.md` → `mining_refine.md` (optional) → `mining_reduce.md`
- **Incremental clustering**: `assign_candidates.md` (when a small set of new candidates arrives)
- **Human-guided naming**: `refine_cluster.md` (optional, applies a user note)
- **Artifact generation**: `generate_skill.md` and `generate_prompt.md`
- **Optional evaluation**: `evaluate_skill.md`

## Prompt reference (explanation + full template)

### `mining_map.md` — mine candidates from corpus packets

**What it’s for**

- Extracts a small set of high-quality, reusable “candidates” (skills, custom prompts, or “skip”) from a corpus packet containing many user requests + minimal tool traces.

**Where it’s used**

- `src/engine/mining.ts` (`minePackets`), called with an `outputSchema` that expects `{ candidates: CandidateDraft[] }`.

**Template variables**

- `PACKET_CONTENTS`: the corpus packet text to mine.

**Expected output**

- JSON only: `{ "candidates": [ ... ] }` with all required fields present.

**Template**

```text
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
```

### `mining_refine.md` — refine a single candidate with extra context

**What it’s for**

- Takes a single candidate draft plus bounded “deep-dive” excerpts and rewrites the candidate to be more accurate and more transferable (or marks it `skip`).

**Where it’s used**

- `src/engine/mining.ts` (only when a draft sets `needsMoreContext=true`), called with an `outputSchema` expecting a single `CandidateDraft`.

**Template variables**

- `CANDIDATE_JSON`: the initial candidate draft JSON.
- `CONTEXT`: extra excerpts for the requested `requestId` windows.

**Expected output**

- JSON only: a single candidate object with all required fields present.

**Template**

```text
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
```

### `mining_reduce.md` — dedupe and cluster candidates

**What it’s for**

- Consolidates many mined candidates into a smaller set of deduped “clusters” and produces canonical summaries for each cluster.

**Where it’s used**

- `src/engine/mining.ts` (`consolidateCandidatesToClusters`), called with an `outputSchema` expecting `{ clusters: ReduceClusterDraft[] }`.

**Template variables**

- `CANDIDATES_JSON`: a JSON payload with candidate summaries.

**Expected output**

- JSON only: `{ "clusters": [ ... ] }` where each cluster includes `recommendedOutput`, a `canonical` summary, and `memberCandidateIds`.

**Template**

```text
You are consolidating mined candidates into deduped clusters for Codex skills/prompts.

Task:
- Merge duplicates across candidates.
- Split overly broad candidates if they contain multiple distinct intents.
- Drop/mark `skip` for candidates that are clearly project-specific or not procedural.
- Output clusters with canonical summaries and memberCandidateIds.
- recommendedOutput should match the canonical classification (skill|prompt|skip).
- Classification reminder:
  - `skill`: implicit, reusable workflow Codex should auto-invoke.
  - `prompt`: explicit slash-command template/checklist.
  - `skip`: one-off, project-specific, or non-procedural.
- Canonical naming rules:
  - `title`: **1–3 words**, generic, no project names, no paths.
  - `description`: one crisp sentence.
- Output must include ALL fields defined by the schema. Use empty arrays when none.
- DO NOT use tools. Output JSON only.

Candidates JSON:
{{CANDIDATES_JSON}}
```

### `assign_candidates.md` — assign new candidates into existing clusters

**What it’s for**

- Incrementally updates clustering: given existing clusters and a batch of *new* candidates, it assigns each candidate to an existing cluster or proposes new clusters.

**Where it’s used**

- `src/cli.ts` (`assignNewCandidatesToClusters`), called with an `outputSchema` expecting `{ assign: [...], newClusters: [...] }`.

**Template variables**

- `EXISTING_CLUSTERS_JSON`: summary of existing clusters.
- `NEW_CANDIDATES_JSON`: summary of newly mined candidates.

**Expected output**

- JSON only, and every new candidate must appear exactly once (either in `assign` or inside a `newClusters[*].memberCandidateIds` list).

**Template**

```text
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
```

### `refine_cluster.md` — refine a cluster’s name/description from a user note

**What it’s for**

- Applies an explicit human instruction (“refine note”) to improve the cluster name and description while keeping it generic.

**Where it’s used**

- `src/cli.ts` (`refineClusterDecisions`), called with an `outputSchema` expecting `{ name, description }`.

**Template variables**

- `CLUSTER_JSON`: cluster summary (canonical fields + evidence excerpts).
- `REFINE_NOTE`: the user’s instruction text (may be empty).

**Expected output**

- JSON only with fields: `name`, `description`.

**Template**

```text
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
```

### `generate_skill.md` — generate a Codex `SKILL.md` file

**What it’s for**

- Produces a complete Codex skill file (`SKILL.md`) from a chosen cluster summary, following a “skill-creator rubric” supplied by this tool.

**Where it’s used**

- `src/engine/generateArtifacts.ts` (`generateSkill`), and the output is written to disk and linted.

**Template variables**

- `SKILL_CREATOR_RUBRIC`: rubric text (the “rules of the road” for authoring a skill).
- `SKILL_NAME`, `SKILL_DESCRIPTION`, `SKILL_INTENT`
- `TRIGGER_HINTS`, `INPUTS`, `OUTPUTS`, `LIMITATIONS`
- `EVIDENCE`: short evidence snippets supporting the cluster.

**Expected output**

- Markdown only: a complete `SKILL.md` with YAML front matter.

**Template**

```text
You are writing a Codex SKILL.md file. Follow the skill-creator rubric and produce a clean, reusable skill.

Skill-creator rubric:
{{SKILL_CREATOR_RUBRIC}}

Skill specification:
- Name: {{SKILL_NAME}}
- Description: {{SKILL_DESCRIPTION}}
- Intent: {{SKILL_INTENT}}
- Trigger hints:
{{TRIGGER_HINTS}}
- Inputs:
{{INPUTS}}
- Outputs:
{{OUTPUTS}}
- Limitations:
{{LIMITATIONS}}
- Evidence:
{{EVIDENCE}}

Requirements:
- Output ONLY the complete SKILL.md content.
- Must include YAML front matter with name and description.
- Do NOT wrap the output in a Markdown code fence (no ```).
- Use concise, step-by-step instructions.
- Keep it generic and transferable (no repo names, no paths, no usernames).
- Do not include analysis or extra commentary.
```

### `generate_prompt.md` — generate a Codex custom prompt Markdown file

**What it’s for**

- Produces a complete Markdown prompt file (for `~/.codex/prompts/`) with YAML front matter and a reusable prompt body intended for explicit invocation (e.g., as a slash command).

**Where it’s used**

- `src/engine/generateArtifacts.ts` (`generatePrompt`), and the result is validated for required front matter fields before being written.

**Template variables**

- `PROMPT_NAME`, `PROMPT_DESCRIPTION`, `PROMPT_INTENT`
- `TRIGGER_HINTS`, `INPUTS`, `OUTPUTS`, `LIMITATIONS`
- `EVIDENCE`

**Expected output**

- Markdown only: complete file with YAML front matter containing `description` and `argument-hint`.

**Template**

```text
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
```

### `evaluate_skill.md` — quick yes/no trigger check

**What it’s for**

- Given a candidate skill (name/description) and a representative user request, answers whether the skill should trigger.

**Where it’s used**

- `src/engine/evaluate.ts` (`evaluateSkill`), parsed by checking whether the response starts with `y` or `n`.

**Template variables**

- `SKILL_NAME`
- `SKILL_DESCRIPTION`
- `USER_REQUEST`

**Expected output**

- A single word: `yes` or `no`.

**Template**

```text
You are evaluating a Codex skill.

Skill name: {{SKILL_NAME}}
Skill description: {{SKILL_DESCRIPTION}}

User request: {{USER_REQUEST}}

Would this skill be appropriate to trigger? Respond with a single word: yes or no.

```

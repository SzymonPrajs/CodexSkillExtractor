# CodexSkillExtractor — Implementation Plan

> Goal: turn your existing Codex chat history into **reusable, versioned “skills” and/or “custom prompts”** that you can install into Codex so future tasks become faster, more reliable, and less repetitive—without stuffing giant histories into context.
>
> **Agent instruction:** After implementing *any* step/MVP described in this plan, immediately update `CHECKLIST.md` by ticking off the corresponding checklist items (and add brief notes when needed) before moving on.

---

## High-level summary

**CodexSkillExtractor** is an `npx`-runnable CLI that:

1. **Scans Codex session logs** stored locally under `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` (restricted to 2025 & 2026 by default).
2. **Builds a lightweight “index”** of what happened in each session (prompts + outcome summaries as the chat progresses), without reading every token.
3. **Finds candidate reusable behaviors** (skills and/or prompts) primarily via **Codex** over a **compressed “synopsis” corpus** (user inputs + final outcomes), using heuristics only to **strip obvious noise** (tool output blobs, patch hunks, boilerplate env dumps, etc.).
4. **Clusters similar candidates** so you don’t get 50 near-duplicate skills.
5. Provides an **interactive terminal flow** where you select what to generate:

   * **Codex skills**: saved as `SKILL.md` bundles under `.codex/skills/<skill-name>/` (repo-scoped) or `~/.codex/skills/<skill-name>/` (user-scoped).
   * **Codex custom prompts**: saved as Markdown files under `~/.codex/prompts/` (user-only, invoked explicitly as slash commands).
6. Uses **Codex locally** (default: official **Codex SDK**; optional experimental `codex app-server` backend) to do the heavy summarization + skill drafting, using your existing Codex authentication and your chosen model (default `gpt-5.2` with **medium** reasoning effort).
7. Implements **incremental caching** so reruns only process new/changed session logs.

---

## Why this works without exploding context

Codex skills are explicitly designed to keep context small:

* A skill is a directory containing `SKILL.md` (YAML front matter + optional body) and optional assets/scripts.
* **Codex injects only the skill’s name, description, and file path into runtime context**; the body is **not** injected unless the skill is explicitly invoked.

This means you can have *many skills* without dumping all instructions into every run—your worry about “adding all skills to context” is largely addressed at the platform level, as long as you keep **descriptions short and discriminative**.

---

## What counts as a “skill” vs “prompt” vs “nothing”

This tool should **not** blindly turn every session into a skill. A good extractor needs a strong taxonomy.

### A “skill” should be…

Reusable behavior that Codex can **discover automatically** and apply consistently. Use skills for:

* repeatable workflows (“when asked to do X, follow these steps, run these checks”)
* tool-driven routines (shell commands, repo navigation patterns, data extraction, report generation)
* institutional best practices (security checks, formatting rules, review checklists)
* analysis pipelines (e.g., “load CSV → validate → summarize → plot → export report”)

Codex guidance: skills are for shared behavior / best practices; avoid one-offs and keep them focused.

### A “custom prompt” should be…

Reusable instructions you explicitly invoke (like a slash command), typically when:

* your usage is “template prompt → fill in arguments → run”
* it doesn’t need to be automatically selected by Codex
* it’s personal and not meant to ship with a repo

Custom prompts live in `~/.codex/prompts`, are Markdown files with YAML front matter, and are invoked via `/prompts:<name>`.

### “Nothing” should be created when…

* it’s a one-off bugfix tightly coupled to a specific codebase state
* it’s purely exploratory conversation with no stable procedure
* it’s too broad (“how to build a startup”) or too context-dependent

CodexSkillExtractor should be comfortable outputting **zero** skills/prompts for some users.

---

## Assumptions and constraints from Codex today

These guide the implementation.

### Session storage format & where to read

Codex stores per-session logs as JSONL files under date-sharded directories:

* `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`
* The logs are JSON Lines and contain message types, timestamps, outputs, token usage, etc.

CodexSkillExtractor will:

* default to scanning only 2025 and 2026 subtrees
* accept overrides for:

  * `CODEX_HOME` (if present) and/or `--codex-home` CLI flag (many docs/issues refer to `$CODEX_HOME/sessions/...`).

### Skills format & location

Manual skill creation expects:

* repo-scoped: `.codex/skills/<skill-name>/SKILL.md`
* user-scoped: `~/.codex/skills/<skill-name>/SKILL.md`
* required YAML fields:

  * `name` (≤ 100 chars, single line)
  * `description` (≤ 500 chars, single line)

### Custom prompts format & location

Custom prompts:

* live in `~/.codex/prompts/`
* are top-level Markdown files only (no subdirectories)
* include YAML front matter like `description:` and `argument-hint:`

### Model selection & reasoning effort knobs

Codex CLI supports:

* `--model` / `-m` global flag
* config key `model_reasoning_effort = "medium"` etc (sample config).
* Codex config lives at `~/.codex/config.toml`.

CodexSkillExtractor will implement a model selector, defaulting to:

* model: `gpt-5.2` (non-`-codex`)
* reasoning effort: `medium`

(And it will still allow `gpt-5.2-codex` or others if the user chooses.)

---

## Architecture overview

### Components

1. **Session Scanner**

   * walks `~/.codex/sessions/2025/**/rollout-*.jsonl` and `.../2026/**/rollout-*.jsonl`
   * emits a stable session identifier (from file path + name)

2. **Session Parser**

   * streams JSONL lines → typed “events”
   * extracts “prompt & outcome summary” slices without loading everything
   * produces two derived views:

     * **SessionDigest** (thin but structured; can include tool call metadata and token stats)
     * **SessionSynopsis** (aggressively compressed: user inputs + final outcomes; minimal/no tool detail)

3. **Corpus Builder (filters + packing)**

   * removes obvious noise (tool outputs, patch hunks, boilerplate)
   * batches many synopses into a few “corpus packets” sized for the model context window

4. **LLM Miner & Canonicalizer (Codex-first)**

   * uses **Codex** (SDK preferred; optional app-server backend) to:

     * mine candidates directly from corpus packets (map step)
     * consolidate/dedupe candidates across packets (reduce step)
     * produce canonical skill/prompt specs (name/description/intent/triggers)
     * (optionally) draft `SKILL.md` / prompt Markdown after human selection

5. **Consolidation & Clustering**

   * primarily Codex-driven dedupe/merge of mined candidates
   * optional local similarity pre-grouping to reduce LLM load (feature-flagged)

6. **Interactive TUI**

   * shows clusters, evidence, “why this is a candidate”
   * multi-select + edit names/descriptions
   * choose install location and output

7. **Skill/Prompt Generator**

   * writes files to appropriate Codex directories
   * validates YAML front matter + file structure

8. **Cache / Incremental State**

   * remembers processed sessions and extracted intermediate results
   * supports re-run that only processes new/changed sessions

---

## Data structures + JSON schema (intermediate cache objects)

These are the core **intermediate objects** persisted between stages (as standalone JSON files by default; optionally backed by a database later). Treat these as an on-disk contract:

* include a `schemaVersion` field for migrations
* validate at read/write boundaries (e.g., with `ajv`, ideally from shared TypeBox schemas) so corrupted caches fail fast

### SessionDigest (thin session index)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "SessionDigest",
  "type": "object",
  "additionalProperties": false,
  "required": ["schemaVersion", "createdAt", "sessionId", "date", "rolloutPath", "items"],
  "properties": {
    "schemaVersion": { "const": 1 },
    "createdAt": { "type": "string", "format": "date-time" },
    "sessionId": { "type": "string", "minLength": 1 },
    "date": { "type": "string", "pattern": "^\\\\d{4}-\\\\d{2}-\\\\d{2}$" },
    "rolloutPath": { "type": "string", "minLength": 1 },
    "workingDirectory": { "type": "string" },
    "items": {
      "type": "array",
      "items": {
        "oneOf": [
          {
            "type": "object",
            "additionalProperties": false,
            "required": ["kind", "text"],
            "properties": {
              "kind": { "const": "user_prompt" },
              "text": { "type": "string" },
              "ts": { "type": "string", "format": "date-time" }
            }
          },
          {
            "type": "object",
            "additionalProperties": false,
            "required": ["kind", "text"],
            "properties": {
              "kind": { "const": "assistant_summary" },
              "text": { "type": "string" },
              "ts": { "type": "string", "format": "date-time" }
            }
          },
          {
            "type": "object",
            "additionalProperties": false,
            "required": ["kind", "text"],
            "properties": {
              "kind": { "const": "assistant_plan" },
              "text": { "type": "string" },
              "ts": { "type": "string", "format": "date-time" }
            }
          },
          {
            "type": "object",
            "additionalProperties": false,
            "required": ["kind", "tool", "summary"],
            "properties": {
              "kind": { "const": "tool_call" },
              "tool": { "type": "string", "minLength": 1 },
              "command": { "type": "string" },
              "summary": { "type": "string" },
              "ts": { "type": "string", "format": "date-time" }
            }
          }
        ]
      }
    },
    "totals": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "inputTokens": { "type": "integer", "minimum": 0 },
        "cachedInputTokens": { "type": "integer", "minimum": 0 },
        "outputTokens": { "type": "integer", "minimum": 0 },
        "reasoningTokens": { "type": "integer", "minimum": 0 },
        "toolTokens": { "type": "integer", "minimum": 0 },
        "totalTokens": { "type": "integer", "minimum": 0 }
      }
    },
    "stats": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "userMessages": { "type": "integer", "minimum": 0 },
        "assistantMessages": { "type": "integer", "minimum": 0 },
        "assistantReasoning": { "type": "integer", "minimum": 0 },
        "toolCalls": { "type": "integer", "minimum": 0 },
        "toolOutputs": { "type": "integer", "minimum": 0 },
        "customToolCalls": { "type": "integer", "minimum": 0 },
        "customToolOutputs": { "type": "integer", "minimum": 0 },
        "images": { "type": "integer", "minimum": 0 },
        "inputTextParts": { "type": "integer", "minimum": 0 },
        "outputTextParts": { "type": "integer", "minimum": 0 }
      }
    }
  }
}
```

### SessionSynopsis (compressed view for mining)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "SessionSynopsis",
  "type": "object",
  "additionalProperties": false,
  "required": ["schemaVersion", "createdAt", "sessionId", "date", "rolloutPath", "userInputs"],
  "properties": {
    "schemaVersion": { "const": 1 },
    "createdAt": { "type": "string", "format": "date-time" },
    "sessionId": { "type": "string", "minLength": 1 },
    "date": { "type": "string", "pattern": "^\\\\d{4}-\\\\d{2}-\\\\d{2}$" },
    "rolloutPath": { "type": "string", "minLength": 1 },
    "workingDirectory": { "type": "string" },
    "userInputs": { "type": "array", "items": { "type": "string" } },
    "finalOutcome": { "type": "string" },
    "counts": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "turns": { "type": "integer", "minimum": 0 },
        "toolCalls": { "type": "integer", "minimum": 0 },
        "images": { "type": "integer", "minimum": 0 }
      }
    },
    "tokens": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "input": { "type": "integer", "minimum": 0 },
        "cachedInput": { "type": "integer", "minimum": 0 },
        "output": { "type": "integer", "minimum": 0 },
        "reasoning": { "type": "integer", "minimum": 0 },
        "total": { "type": "integer", "minimum": 0 }
      }
    },
    "redactions": { "type": "array", "items": { "type": "string" } }
  }
}
```

### CorpusPacket (batched synopses for fewer Codex calls)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "CorpusPacket",
  "type": "object",
  "additionalProperties": false,
  "required": ["schemaVersion", "createdAt", "packetId", "sessionIds", "estimatedTokens", "format", "path"],
  "properties": {
    "schemaVersion": { "const": 1 },
    "createdAt": { "type": "string", "format": "date-time" },
    "packetId": { "type": "string", "minLength": 1 },
    "sessionIds": { "type": "array", "items": { "type": "string" }, "minItems": 1 },
    "estimatedTokens": { "type": "integer", "minimum": 0 },
    "format": { "enum": ["md", "json"] },
    "path": { "type": "string", "minLength": 1 }
  }
}
```

### Candidate (Codex-mined)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Candidate",
  "type": "object",
  "additionalProperties": false,
  "required": ["schemaVersion", "createdAt", "candidateId", "classification", "title", "description", "intent", "supportingSessions"],
  "properties": {
    "schemaVersion": { "const": 1 },
    "createdAt": { "type": "string", "format": "date-time" },
    "candidateId": { "type": "string", "minLength": 1 },
    "classification": { "enum": ["skill", "prompt", "skip"] },
    "title": { "type": "string", "minLength": 1 },
    "description": { "type": "string", "minLength": 1 },
    "intent": { "type": "string", "minLength": 1 },
    "triggerHints": { "type": "array", "items": { "type": "string" } },
    "inputs": { "type": "array", "items": { "type": "string" } },
    "outputs": { "type": "array", "items": { "type": "string" } },
    "limitations": { "type": "array", "items": { "type": "string" } },
    "supportingSessions": {
      "type": "array",
      "minItems": 1,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["sessionId", "rolloutPath"],
        "properties": {
          "sessionId": { "type": "string", "minLength": 1 },
          "rolloutPath": { "type": "string", "minLength": 1 },
          "evidenceQuotes": { "type": "array", "items": { "type": "string" } }
        }
      }
    },
    "needsMoreContext": { "type": "boolean" },
    "contextRequests": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["sessionId", "request"],
        "properties": {
          "sessionId": { "type": "string", "minLength": 1 },
          "request": { "type": "string", "minLength": 1 }
        }
      }
    }
  }
}
```

### Cluster (deduped/canonical candidate group)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Cluster",
  "type": "object",
  "additionalProperties": false,
  "required": ["schemaVersion", "createdAt", "clusterId", "recommendedOutput", "canonical", "memberCandidateIds", "evidence", "stats"],
  "properties": {
    "schemaVersion": { "const": 1 },
    "createdAt": { "type": "string", "format": "date-time" },
    "clusterId": { "type": "string", "minLength": 1 },
    "recommendedOutput": { "enum": ["skill", "prompt", "skip"] },
    "canonical": {
      "type": "object",
      "additionalProperties": false,
      "required": ["title", "description", "intent"],
      "properties": {
        "title": { "type": "string", "minLength": 1 },
        "description": { "type": "string", "minLength": 1 },
        "intent": { "type": "string", "minLength": 1 },
        "triggerHints": { "type": "array", "items": { "type": "string" } },
        "inputs": { "type": "array", "items": { "type": "string" } },
        "outputs": { "type": "array", "items": { "type": "string" } },
        "limitations": { "type": "array", "items": { "type": "string" } }
      }
    },
    "memberCandidateIds": { "type": "array", "minItems": 1, "items": { "type": "string", "minLength": 1 } },
    "evidence": {
      "type": "array",
      "minItems": 1,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["sessionId", "rolloutPath", "excerpt", "position"],
        "properties": {
          "sessionId": { "type": "string", "minLength": 1 },
          "rolloutPath": { "type": "string", "minLength": 1 },
          "excerpt": { "type": "string", "minLength": 1 },
          "position": { "type": "integer", "minimum": 0 }
        }
      }
    },
    "stats": {
      "type": "object",
      "additionalProperties": false,
      "required": ["sessionCount", "memberCount"],
      "properties": {
        "sessionCount": { "type": "integer", "minimum": 0 },
        "memberCount": { "type": "integer", "minimum": 0 }
      }
    },
    "scores": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "confidence": { "type": "number", "minimum": 0, "maximum": 1 },
        "value": { "type": "number", "minimum": 0 }
      }
    }
  }
}
```

---

## Proposed npm project directory layout

Keep modules stage-aligned so the pipeline reads like the plan:

```text
src/
  cli.ts
  scan/         # file discovery + manifest build
  parse/        # JSONL streaming + SessionDigest extraction + redaction
  cluster/      # heuristics + similarity + cluster materialization
  engine/       # app-server + SDK backends; structured output adapters
  ui/           # interactive terminal UI flows (cluster review + edits)
  cache/        # file-based cache (JSON) + migrations + schema validation helpers
  shared/       # paths, logging, types, small utilities
```

---

## CLI design and UX

### Execution & distribution

* Published npm package (example name): `codex-skill-extractor`
* Bin name (derived): `codex-skill-extractor`
* Run via npx:

```bash
npx codex-skill-extractor
```

**Single-command interactive entrypoint (requested):**

Provide a *single* “do it all” command that runs the full interactive flow end‑to‑end.
Proposed user-facing options (pick one as the final default later):

* `npx extract_codex_skills` (alias that maps to the same CLI)
* `npm run extract_codex_skills` (script alias that runs the default `run`)

This should remain the **primary** path for typical usage, while other subcommands stay available for testing/debugging.

**Build separation requirement (update):**

* The single-command flow should **not** build; it should run cleanly and immediately.
* `npm run extract_codex_skills` should call `node dist/cli.js` only.
* `npm run build` remains explicit.
* If `dist/` is missing in a dev checkout, print a friendly, short message:
  “Build required: run `npm run build` first.”

### Suggested CLI flags

* `--codex-home <path>`: override `~/.codex`
* `--years 2025,2026`: override the year filter
* `--since YYYY-MM-DD` / `--until YYYY-MM-DD`: finer filters (optional feature)
* `--model <name>`: model selector (default `gpt-5.2`)
* `--reasoning-effort low|medium|high`: default `medium`
* `--engine sdk|app-server`: default `sdk` (recommended); keep `app-server` as an experimental backend
* `--dry-run`: generate a report, don’t write skills
* `--out <dir>`: write generated skill artifacts somewhere else first
* `--install repo|user|none`: default interactive
* `--max-sessions <n>`: limit scan (useful for first run)
* `--max-tokens <n>`: budgeting guardrail for LLM calls (soft cap)
* `--redact-secrets`: enable aggressive redaction before LLM calls
* `--synopsis-mode outcomes-only|balanced`: default `balanced` (keep minimal tool metadata vs outcomes-only)
* `--packet-max-tokens <n>`: target max tokens per corpus packet (e.g., 100k–200k)
* `--mine-mode codex|hybrid`: default `codex` (hybrid keeps optional local pre-grouping)

### Interactive flow (recommended)

1. **Scan summary**
   “Found 1,248 sessions; 215 new/changed; built 8 corpus packets; Codex mined 53 candidates.”

2. **Candidate clusters view**
   Each cluster shows:

   * proposed skill name
   * short description
   * number of supporting sessions
   * top “evidence snippets” (short extracted prompt + outcome summary)
   * confidence score

3. **Decisions per cluster**

   * Generate skill
   * Generate custom prompt
   * Skip
   * Merge with another cluster
   * Edit (name/description/tags/triggers)

4. **Install step**

   * Write selected skills to `.codex/skills/…` (repo) or `~/.codex/skills/…` (user)
   * Write prompts to `~/.codex/prompts/…`
   * Write a run report to `${STATE_DIR}/reports/<profile-id>/run-*.json` (and optionally add a repo-local Markdown summary later)

5. **Done + next steps**

   * instruct user to restart Codex (skills/prompt docs mention restart/reload)

### Terminal UX (state-of-the-art design)

Goal: replace raw JSON logging with a clean, modern, highly readable TUI-style output that feels “premium” while staying fast and compatible with CI/non‑TTY.

**Principles**

* **Quiet by default**: no raw JSON logs; reserve structured logs for `--verbose` or `--json`.
* **Single-screen clarity**: show a branded header, then concise status blocks.
* **Progress-first**: show progress bars/spinners for long stages and instant summaries for short ones.
* **Signal > noise**: highlight only the most meaningful counts (sessions, candidates, clusters, selected outputs).
* **TTY-aware**: degrade gracefully to plain text when not a TTY or when `--no-ui` is set.

**Visual layout concept (sample)**

```
╭────────────────────────────────────────────────────────────╮
│  ⌁ Codex Skill Extractor                                   │
│  Turn your Codex history into reusable skills & prompts    │
│  Model: gpt-5.2  ·  Reasoning: medium  ·  Engine: SDK       │
╰────────────────────────────────────────────────────────────╯

Scan overview
  Sessions found: 684  ·  New/changed: 684  ·  Ignored: 12
  Turns: 9,142 (user 3,461 · assistant 5,681)  ·  Tool calls: 418
  Tokens (visible): in 2.1M · out 1.6M · total 3.7M
  Notes: “Reasoning tokens” aren’t recorded in session logs.

Stage progress
  [1/6] Parsing sessions      ████████████░░  521/684
  [2/6] Building synopses     ███████████░░░  521/684
  [3/6] Packing corpus        ✔  8 packets (est 180k tokens each)
  [4/6] Mining candidates     ⏳  3/8 packets  ·  calls 3  ·  tokens 120k / 1.4M
  [5/6] Consolidating clusters ✔  37 clusters (calls 1)
  [6/6] Ready for review      ✔  37 clusters (interactive)

Suggested now: “Repo bootstrapping checklist”, “API test harness setup”, …
```

**Header + branding**

* Small ASCII/Unicode logo (one line), short tagline.
* Show model, reasoning effort, engine, date range, codex home path (truncated).
* Use `boxen` or a custom border; color via `kleur`/`colorette` (fallback to plain).

**Progress behavior**

* Use `ora` for spinners and `cli-progress` (or `log-update`) for bars.
* For heavy loops (parsing sessions, canonicalization), show **counts + rate + ETA**.
* Canonicalization stage should show **token budget used/remaining** and **LLM calls**.
* Rotate “Suggested now:” titles from the top clusters as they emerge.

**Metrics to display**

* Sessions found, new/changed, skipped (by ignore rules).
* Turns (user/assistant split), tool calls, and “thinking” lines if detectable.
* Tokens in/out/total from logs (if present); otherwise report “N/A”.
* LLM usage: calls, total tokens used, elapsed time, budget remaining.

**End-of-run summary**

* Generated: X skills, Y prompts, Z skipped.
* Written to: repo/user/custom output paths.
* Next step: “Restart Codex to load new skills/prompts.”

**Tooling suggestion (UX stack)**

* `@inquirer/prompts` for selection/edit steps (already chosen).
* `ora` for spinners; `cli-progress` for bars; `log-update` for single‑line updates.
* `kleur`/`colorette` for colors; optional `boxen` for header.
* Provide `--plain` or `--no-ui` to disable animations and color.

---

## Detailed implementation stages

## Stage 0 — Repo bootstrap and packaging

### 0.1 Choose stack

* Node.js **20+ minimum**, target the current Active LTS when possible (Node **24** as of early 2026)
* TypeScript for safety when parsing JSONL and emitting files
* Build/run tooling (recommended):

  * dev runner: `tsx` (fast) or Node’s built-in `--watch`
  * build: `tsup` (esbuild-powered) or plain `tsc` (simpler, slower)
* Suggested libraries:

  * CLI args: `cac` (lightweight) or `commander` (feature-rich); avoid `yargs` unless you need its ecosystem
  * Interactive UI: `@inquirer/prompts` (modern Inquirer) or `@clack/prompts` (lightweight); use `ink` only if you need a full React TUI
  * File discovery: `tinyglobby` (minimal + fast) or `fast-glob`
  * Streaming JSONL parsing: custom line reader + `JSON.parse` with try/catch
  * Schema/types: `@sinclair/typebox` + `ajv` (single source of truth for TS types + JSON Schema); alternative: `zod`
  * Cache: file-based JSON (default; portable; zero native deps); keep a DB backend optional if needed later
  * Logging: `pino` (fast) or a small custom logger
  * YAML: `yaml` (preferred over `js-yaml`)
  * Child processes: `execa` (better ergonomics than raw `spawn`)

### 0.2 Package setup

* `package.json`:

  * `"bin": { "codex-skill-extractor": "dist/cli.js" }`
  * `files`: `dist/**`, `README.md`, `LICENSE`
* `tsconfig` for NodeNext / ESM
* `npm publish` pipeline (GitHub Actions optional)

### 0.3 Add “self-check” command

Before doing anything, make the CLI validate:

* `~/.codex` exists or `--codex-home` provided
* `sessions/` folder exists
* codex binary is available in PATH (or provide override)
* user is logged in (soft-check by attempting a trivial Codex call later)

---

## Stage 1 — Locate and scan session history

### 1.1 Resolve Codex home

Resolution order:

1. `--codex-home`
2. `process.env.CODEX_HOME`
3. `~/.codex` default

### 1.2 Scan only target years

Scan patterns:

* `${CODEX_HOME}/sessions/2025/*/*/rollout-*.jsonl`
* `${CODEX_HOME}/sessions/2026/*/*/rollout-*.jsonl`

This matches the known date sharding and rollout filenames.

### 1.3 Build a file manifest

For each rollout file:

* absolute path
* relative path from `CODEX_HOME`
* size
* mtime
* inferred date (from folder path)
* inferred session id (from filename suffix)
* (optional) hash of first N KB for change detection

Persist this manifest into cache (Stage 2).

---

## Stage 2 — Incremental caching system

### 2.1 Cache goals

* Rerunning should be fast:

  * avoid re-reading JSONL for already processed rollout files
  * avoid re-calling Codex for unchanged candidates
* Cache must be robust:

  * handle log file updates (append-only logs)
  * handle moved files (rare, but possible)
  * handle version upgrades of CodexSkillExtractor

### 2.2 Cache location and format

Recommended:

* `${STATE_DIR}` (default: `~/.codex-skill-extractor`)

  * `cache/` (recommended; file-based JSON cache)
  * `reports/` (optional)
  * `sdk-codex-home/` (optional; used only to keep the extractor’s own Codex SDK sessions out of your main `~/.codex/sessions`)

Recommended JSON cache layout (fast enough, easy to inspect, no DB required):

* `${STATE_DIR}/cache/<profile-id>/meta.json` (schema versions, generator version)
* `${STATE_DIR}/cache/<profile-id>/manifest.json` (rollout file manifest + change keys)
* `${STATE_DIR}/cache/<profile-id>/digests/<rollout_file_key>.json` (SessionDigest)
* `${STATE_DIR}/cache/<profile-id>/synopses/<rollout_file_key>.json` (SessionSynopsis)
* `${STATE_DIR}/cache/<profile-id>/packets/<packetId>.md|.json` (CorpusPacket content + metadata)
* `${STATE_DIR}/cache/<profile-id>/mining/…` (per-packet mining results + refinement cache)
* `${STATE_DIR}/cache/<profile-id>/candidates/<candidateId>.json` (Candidate)
* `${STATE_DIR}/cache/<profile-id>/clusters/<clusterId>.json` (Cluster)
* `${STATE_DIR}/cache/<profile-id>/ui-state.json` (optional; last filters/decisions)
* `${STATE_DIR}/reports/<profile-id>/run-*.json` (run reports)

Implementation notes:

* write files atomically (tmp file + rename) to avoid corruption on crash
* shard large directories if needed (e.g., `digests/ab/<key>.json`)
* keep small “index” files (like `candidates.index.json`) if UI needs fast listing without scanning all objects

`<profile-id>` should be stable per scanned Codex home (e.g., `sha1(codexHome).slice(0, 12)`) so multiple Codex homes don’t collide.

Why not JSONL for the cache?

* JSONL is great for **append-only logs** (like Codex session rollouts), but caches need updates:
  * if you “update” a record in JSONL you either rewrite the file or append a new version and build an index/compaction step
  * that complexity usually outweighs the benefit here

If you later need faster ad-hoc querying/search, add an optional DB backend behind an interface (SQLite for general querying; DuckDB if you specifically want analytics-style queries) — but don’t start with a DB unless you feel the pain.

### 2.3 Cache keys

* `rollout_file_key = sha1(path + size + mtime)` (or tuple)
* store:

  * `parsed_summary_version` (for migration)
  * extracted “thin summary” (Stage 3)
  * discovered candidate fragments (Stage 4)
  * embeddings/signatures for clustering (Stage 6)

### 2.4 Rerun behavior

On rerun:

* re-scan manifest
* compute “new or changed files”
* only parse + extract from those files
* re-cluster only the impacted clusters (or do full recluster if simple)

---

## Stage 3 — Parse JSONL sessions (thin extraction)

This stage is about **saving tokens** and building a “thin index” without asking a model yet.

### 3.1 Streaming parser

* Read file line-by-line (don’t load into memory)
* For each JSON line:

  * parse
  * store only fields needed for index
  * ignore huge tool outputs unless whitelisted

### 3.2 What to extract “first”

You said: “read the prompts and outcome summaries of the chats first (as they go, not just at end).”
So define “thin extraction” as:

* **User prompts** (text of user messages)
* **Outcome summaries** if present (Codex often produces summaries; logs contain structured events and token usage)
* **Plan-ish steps** (if there are explicit plan events)
* **Tool call summaries** (command invoked + exit code + short stdout/stderr sample)
* **Turn boundaries** and token usage totals (for “effort scoring”)

### 3.3 Output: SessionDigest

Store something like:

```ts
type SessionDigest = {
  schemaVersion: 1;
  createdAt: string; // ISO-8601
  sessionId: string;
  date: string; // YYYY-MM-DD
  rolloutPath: string;

  // Optional: extracted from environment context inside the log.
  workingDirectory?: string;

  // "thin" items in chronological order
  items: Array<
    | { kind: "user_prompt"; text: string; ts?: string }
    | { kind: "assistant_summary"; text: string; ts?: string }
    | { kind: "assistant_plan"; text: string; ts?: string }
    | { kind: "tool_call"; tool: string; command?: string; summary: string; ts?: string }
  >;

  totals?: {
    inputTokens?: number;
    cachedInputTokens?: number;
    outputTokens?: number;
    reasoningTokens?: number;
    toolTokens?: number;
    totalTokens?: number;
  };

  // Optional: richer counters derived from JSONL payloads.
  // (Prefer this over guessing from `items` whenever possible.)
  stats?: {
    userMessages?: number;
    assistantMessages?: number;
    assistantReasoning?: number;
    toolCalls?: number;
    toolOutputs?: number;
    customToolCalls?: number;
    customToolOutputs?: number;
    images?: number;
    inputTextParts?: number;
    outputTextParts?: number;
  };
};
```

### 3.3b Output: SessionSynopsis (compressed view for Codex mining)

This is the main representation fed to Codex for “candidate mining”. It should be small and information-dense and intentionally omit noisy details.

Design goals:

* keep the *user intent* and the *final outcome* (what actually worked)
* keep enough metadata to help Codex detect reusability (repo/workdir, high-level tool usage counts, token totals)
* remove/replace blobs: tool outputs, patch hunks, boilerplate env dumps, long code blocks

```ts
type SessionSynopsis = {
  schemaVersion: 1;
  createdAt: string;
  sessionId: string;
  date: string; // YYYY-MM-DD
  rolloutPath: string;
  workingDirectory?: string;

  userInputs: string[]; // usually 1..N, but truncated by policy
  finalOutcome?: string; // assistant final message OR explicit summary event (if present)

  counts?: {
    turns?: number;
    toolCalls?: number;
    images?: number;
  };
  tokens?: {
    input?: number;
    cachedInput?: number;
    output?: number;
    reasoning?: number;
    total?: number;
  };

  // Transparency: what was removed/normalized.
  redactions?: string[]; // e.g., ["tool_outputs", "patch_hunks", "env_boilerplate"]
};
```

### 3.3c Output: CorpusPacket (batch synopses into “few big docs”)

Instead of calling Codex hundreds of times (per candidate/session), batch many `SessionSynopsis` objects into a small number of packets sized to fit the model context window. Each packet is a file under cache (Markdown or JSON).

```ts
type CorpusPacket = {
  schemaVersion: 1;
  createdAt: string;
  packetId: string; // hash of contents
  sessionIds: string[];
  estimatedTokens: number;
  format: "md" | "json"; // recommended: md with clear delimiters, or JSON array
  path: string; // file path under cache
};
```

### 3.4 Local redaction pass (recommended)

Before any LLM call later, implement a redaction step:

* detect and mask:

  * API keys (`sk-...`, `AKIA...`, etc.)
  * private URLs
  * email addresses
  * obvious secrets in env var dumps
* keep the *shape* of the text so clustering still works

---

## Stage 4 — Corpus preparation (filters + synopses + packing)

This stage prepares a high-signal “corpus” that Codex can mine efficiently. Heuristics here are **not** trying to *discover* skills; they’re only trying to **strip noise** and preserve the parts that matter.

### 4.1 Keep vs drop (initial policy)

**Keep (high-signal):**

* user inputs (intent + constraints + “do it like this” corrections)
* final outcomes (assistant final message, or explicit summary events if present)
* light metadata: workdir/repo hint, turn/tool/image counts, token totals when available

**Drop/Compress (low-signal noise):**

* raw tool output blobs (keep only tool name + command + exit/short status)
* full patch hunks (keep only file paths touched + 1–2 line summary)
* repeated environment boilerplate (`<environment_context>`, config echoes)
* huge code blocks (replace with `[code omitted]` unless it is the final delivered artifact)

This policy should be configurable and reported to the user at runtime (“filters applied”).

### 4.2 Build `SessionSynopsis` objects

From each `SessionDigest` (or directly from JSONL), produce a `SessionSynopsis`:

* `userInputs`: keep all user messages, but cap by max chars/messages (configurable)
* `finalOutcome`: prefer last assistant message; else latest summary event; else empty
* keep token totals and message/tool/image counts when present
* record what was removed in `redactions[]` for transparency

Persist synopses to cache so reruns don’t rebuild them.

### 4.3 Packetization (“few big docs”)

Batch many synopses into a small number of `CorpusPacket`s sized to fit the model context window.

Recommended packet format: Markdown with clear separators:

* each session block starts with `## Session <id> (<date>)`
* include compact metadata (workdir, token totals, tool counts, images)
* then `### User` and `### Outcome`

Persist packets and their hashes so you only re-mine packets that changed.

### 4.4 Open questions / decisions to confirm

1. **“Outcome” definition:** should `finalOutcome` be strictly the last assistant message, or prefer explicit “summary” events when present (and fall back to last assistant message otherwise)?
2. **Tool visibility:** do we want to drop tool calls entirely, or keep a minimal per-session “tool trace” (tool name + command, no outputs) as metadata so Codex can still discover workflow skills?
3. **Patch handling:** for `apply_patch`, do we keep only touched file paths, or also include a 1–2 line natural-language patch summary?
4. **Mid-session assistant text:** should synopses include only final outcomes, or also include a small number of intermediate assistant summaries/plans when present?
5. **Packet format:** Markdown (human-readable, easy to cite) vs JSON (easier to validate). Default recommendation: Markdown with rigid delimiters.
6. **Scale target:** do you want one “big packet” up to the model limit, or multiple medium packets (safer reruns, easier caching)?

---

## Stage 5 — Codex-driven mining (batch) + canonicalization (map/reduce)

Now we spend tokens, but in **large, efficient batches** (dozens to hundreds of sessions per call) rather than hundreds of tiny calls.

### 5.1 Engine choice

Recommended default: use the official TypeScript **Codex SDK** (`@openai/codex-sdk`).

If you still want `codex app-server`, keep it as an **optional** backend behind `--engine app-server` (it’s explicitly documented as experimental and may change without notice).

So implement an engine abstraction that supports:

* `sdk` engine (primary; stable; supports structured outputs)
* `app-server` engine (optional; experimental; protocol adapter may need updates)

### 5.2 Model selection & reasoning defaults

Implement a model selector in your CLI:

* default: `gpt-5.2`
* reasoning effort: `medium` (mirrors config option `model_reasoning_effort`)
* allow override via flags

You can pass model either through:

* CLI global flag `--model`
* or via `-c model="..."` overrides (Codex supports config overrides).

### 5.3 Map step: mine candidates from each `CorpusPacket`

Instead of “one candidate → one Codex call”, do “one packet → one Codex call”.

For each packet, call Codex with a prompt like:

* “Given these session synopses, propose reusable Codex skills and/or custom prompts.”
* “Return **structured JSON** candidates with: classification, name, description, intent, trigger hints, and supporting sessionIds.”
* “For each candidate, cite 1–5 supporting sessions and include short evidence quotes.”
* “Also return sessions to ignore (one-offs) with a short reason.”

Cache the mining result per packet and only re-run for changed packets.

### 5.4 Candidate schema (Codex-mined)

The mined candidate format should be stable and machine-readable:

```ts
type Candidate = {
  schemaVersion: 1;
  createdAt: string;
  candidateId: string;
  classification: "skill" | "prompt" | "skip";
  title: string;
  description: string;
  intent: string;
  triggerHints?: string[];
  inputs?: string[];
  outputs?: string[];
  limitations?: string[];
  supportingSessions: Array<{
    sessionId: string;
    rolloutPath: string;
    evidenceQuotes?: string[]; // short, optional
  }>;

  // If Codex needs more detail than the synopsis provides.
  needsMoreContext?: boolean;
  contextRequests?: Array<{
    sessionId: string;
    request: string; // e.g., "show the final patch summary" / "include tool command list"
  }>;
};
```

### 5.5 Optional deep-dive step (only when needed)

If `needsMoreContext` is true for important candidates, run a targeted second pass:

* load the full `SessionDigest` for the referenced sessions
* provide a bounded excerpt window (user inputs + final outcome + minimal tool metadata)
* ask Codex to refine the candidate spec

This keeps additional calls small and targeted.

### 5.6 Reduce step: consolidate across packets

Take all mined candidates from all packets (now much smaller than raw sessions) and ask Codex to:

* merge duplicates
* split overly broad candidates
* output final `Cluster` objects (or cluster ids for candidates)

---

## Stage 6 — Consolidation + clustering (Codex-first)

### 6.1 Why clustering matters

Without clustering you’ll generate:

* many near-duplicate skills (bad UX)
* too many overlapping triggers (Codex may pick the wrong one)

Codex docs explicitly warn that overlapping skill intents can prevent correct triggering; descriptions should be narrowed and tested.

### 6.2 Clustering strategy (Codex-first; optional local pre-grouping)

Default (recommended):

* rely on **Stage 5.6 reduce step**: Codex merges duplicates and returns final clusters directly from the mined candidate set.

Optional optimization (only if needed for scale/cost):

1. **Local pre-grouping (cheap)**

   * group by title/trigger token overlap and other cheap signatures
   * goal is *not* to decide correctness, only to reduce the candidate list size per Codex call

2. **Codex merge refinement**

   * for each rough group, ask Codex:

     * “Which are truly the same?”
     * “What’s the best merged canonical skill?”
     * “How should triggers be differentiated if not merged?”

### 6.3 Cluster outputs

Each cluster should contain:

* canonical skill candidate
* session count
* confidence
* sample evidence snippets
* “recommended output” type: skill/prompt/skip

Persist clusters in cache.

---

## Stage 7 — Human-in-the-loop selection UI

This is where your tool becomes *usable*.

### 7.1 UI requirements

In the terminal:

* show clusters sorted by “value”
* support search/filter by:

  * keyword
  * repo path (if detected)
  * tool-heavy vs prompt-heavy
  * session count
* multi-select candidates to generate
* per candidate:

  * choose output type (skill vs prompt)
  * edit name and description
  * edit trigger phrasing
  * choose install location (repo vs user)
  * choose whether to include scripts/assets

### 7.2 Install location logic

Skills:

* repo-scoped `.codex/skills/...` vs user-scoped `~/.codex/skills/...`

Prompts:

* always `~/.codex/prompts/<name>.md` (top-level only)

---

## Stage 8 — Generate skill artifacts (SKILL.md + optional scripts)

### 8.1 Skill directory layout

Generate:

```
.codex/skills/<skill-name>/
  SKILL.md
  scripts/        (optional)
  references/     (optional)
  assets/         (optional)
  codex-skill-extractor.json  (optional provenance metadata)
```

Codex docs call out this pattern and that resources remain on disk to keep runtime context small.

### 8.2 SKILL.md requirements and validation

Enforce:

* YAML front matter with `name` and `description`
* name ≤ 100 chars, single line
* description ≤ 500 chars, single line
* deterministic formatting

Also implement a linter to catch:

* multiline YAML values
* missing `---` delimiters
* invalid UTF-8

### 8.3 Skill content style guide (internal)

CodexSkillExtractor should generate skills that:

* are imperative and step-by-step
* assume no context
* are explicit about triggers in description
* avoid ambiguity
* prefer instructions over scripts unless determinism is needed

### 8.4 Provenance metadata (recommended)

Codex ignores extra YAML keys.
So you can store provenance under `metadata:` without affecting Codex behavior:

* list of source session IDs or rollout file hashes
* generation timestamp
* generator version
* “cluster id”

This helps future incremental updates.

---

## Stage 9 — Generate custom prompts (when appropriate)

### 9.1 Prompt file format

Create:

`~/.codex/prompts/<prompt-name>.md`

With YAML front matter:

* `description: ...`
* `argument-hint: ...`

And body with placeholders like `$FILES`, `$PR_TITLE`, `$ARGUMENTS`, `$1..$9`.

### 9.2 Prompt naming and invocation

Codex will expose it as:

* `/prompts:<prompt-name>`

Remind user that prompts require restart/reload to appear.

### 9.3 Prompt vs skill decision rule

Use prompts when:

* user pattern is “same prompt template repeated”
* there’s minimal tool interaction
* user always explicitly asks for it

Use skills when:

* it should trigger automatically
* there are multi-step workflows
* it benefits from scripts/references/assets

Codex docs: “If you want Codex to implicitly invoke it, use skills.”

---

## Stage 10 — Writing to disk and installing

### 10.1 Safe write behavior

* write to a temp directory first
* validate output
* then move into final location atomically

### 10.2 Conflict resolution

If a skill already exists:

Offer:

* overwrite
* create `-v2` name
* merge into existing skill
* skip

Same for prompts.

### 10.3 Post-install instructions

* Skills: “restart Codex to load the skill”
* Prompts: “restart Codex / reload IDE extension”

---

## Stage 11 — Codex engine integration details

Default to the official TypeScript **Codex SDK** (`@openai/codex-sdk`) and keep `codex app-server` as an optional experimental backend.

### 11.1 SDK engine (primary; recommended)

* Use `@openai/codex-sdk` to run Codex locally via your existing authentication.
* Prefer structured output schemas so canonicalization/merging steps are machine-reliable.
* Persist/associate runs with your local Codex sessions for traceability (where supported).

### 11.2 App-server engine (optional; experimental)

* Spawn `codex app-server` as a child process.
* Communicate over STDIN/STDOUT using the protocol (you’ll need to implement message framing + request/response correlation).
* Pass runtime overrides:

  * `--model gpt-5.2` (default)
  * `-c model_reasoning_effort="medium"`

Because the app-server protocol is experimental, isolate it behind a clean interface and keep it **opt-in** via `--engine app-server`.

---

## Stage 12 — Quality, evaluation, and “does this actually help?”

### 12.1 Deterministic checks

Before writing skills:

* validate YAML constraints
* ensure no symlinks in generated skill dirs (Codex ignores symlinked dirs)
* ensure `SKILL.md` exists in each directory

### 12.2 Behavioral evaluation loop (optional but powerful)

For each generated skill, run a quick automated check:

* create a small prompt that should trigger the skill
* run codex with skills enabled
* check whether it selects or uses the skill (this might require reading Codex output events)

This gives you a measurable “validation metric confirmed that it worked.”

### 12.3 User feedback capture

After a skill is used, you can store local metadata:

* “was this helpful? y/n”
* optionally: store “last used” timestamp

This becomes future ranking/garbage-collection signal.

---

## Stage 13 — Privacy and safety

This project reads local transcripts that may contain:

* secrets
* private data
* company IP

So:

* default to **local-only processing** except when you invoke Codex itself
* implement redaction (Stage 3.4)
* provide an ignore list:

  * skip sessions from certain directories
  * skip sessions containing certain patterns
* write a clear README explaining what is read and what is sent to Codex

---

## Stage 14 — Suggested enhancements beyond your initial list

These are high-impact and align with your goals.

### 14.1 “Workspace grouping”

Extract and group sessions by working directory (often present inside the log), so you can generate repo-specific skills vs personal global skills.

### 14.2 “Skill packs” and enable/disable

If you generate many skills, give users ways to manage:

* create packs:

  * `.codex/skills-pack-data/…`
  * `.codex/skills-pack-git/…`
* provide a CLI command to enable/disable packs by renaming directories

### 14.3 Update mode

Instead of only generating new skills:

* detect when a new session adds evidence to an existing skill
* propose updating that skill (new examples, improved instructions)

### 14.4 “Script extraction” for deterministic reuse

If a session produced a useful script (Python, bash), auto-extract into `scripts/` and reference it from `SKILL.md`, rather than embedding the whole script in instructions.

This keeps the runtime context small (docs emphasize on-disk resources).

### 14.5 Budget controls

Let users set:

* max candidate clusters to process per run
* max LLM calls
* max evidence excerpts per candidate

---

## Concrete “first milestone” build plan

If you want a crisp MVP sequence:

1. **MVP-0:** `npx codex-skill-extractor scan` prints:

   * number of sessions found in 2025–2026
   * list of rollout files (paths)
2. **MVP-1:** Parse JSONL → build SessionDigest cache for each file
3. **MVP-2:** Heuristic candidate extractor → output candidate list + evidence
4. **MVP-3:** Codex summarization pass (via SDK; optional app-server backend) → canonical candidates
5. **MVP-4:** Clustering (simple local similarity) + interactive selection UI
6. **MVP-5:** Generate `SKILL.md` + install into `.codex/skills/…` (repo-scoped)
7. **MVP-6:** Add prompt generation to `~/.codex/prompts/…`
8. **MVP-7:** Incremental caching so reruns only process new logs

---

## Appendix: Key Codex paths and formats

* Codex configuration: `~/.codex/config.toml`
* Session logs: `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`
* Repo-scoped skills: `.codex/skills/<skill-name>/SKILL.md`
* User-scoped skills: `~/.codex/skills/<skill-name>/SKILL.md`
* Custom prompts: `~/.codex/prompts/<name>.md` (top-level only)
* Codex SDK: `@openai/codex-sdk` (recommended integration)
* `codex app-server`: exists but is experimental
* CLI supports `--model` and config overrides `-c key=value`
* Sample config shows `model_reasoning_effort = "medium"`

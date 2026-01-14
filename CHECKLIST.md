# CodexSkillExtractor — Implementation Checklist

Use this as the “source of truth” for implementation progress.

- Tick items as they are implemented.
- Prefer small commits that correspond to one MVP or a coherent subset of one MVP.
- If a checklist item changes scope, update this checklist and `PLAN.md` together.

---

## MVP-0 — Repo bootstrap + packaging (run via `npx`)

- [ ] Choose baseline Node version policy (Node 20+ minimum; recommend current Active LTS), document it in `package.json` + README.
- [ ] Initialize npm package metadata (`name`, `version`, `license`, `repository`, `bin`).
- [ ] Add TypeScript toolchain (`typescript`, `tsx` for dev, `tsup`/`tsc` for build) and a NodeNext/ESM-compatible `tsconfig.json`.
- [ ] Create entrypoint CLI (`src/cli.ts`) and a build output target (`dist/cli.js`).
- [ ] Wire `"bin"` to the compiled entrypoint and verify `npx`/local `npm link` execution works.
- [ ] Add basic logging utility (levels: `info/warn/error/debug`) and a `--verbose` flag.
- [ ] Add a help screen and version flag (`--help`, `--version`).
- [ ] Add a “self-check” command (`scan --self-check` or `doctor`) that validates:
  - [ ] Codex home resolution works
  - [ ] sessions directory exists
  - [ ] `codex` binary is available (or show actionable error)
  - [ ] basic filesystem permissions are OK for cache/output directories
- [ ] Add minimal scripts:
  - [ ] `npm run build`
  - [ ] `npm run typecheck`
  - [ ] `npm run lint` (only if you choose to set up linting; keep it minimal)

**Definition of done:** `npx codex-skill-extractor --help` runs and shows a coherent CLI skeleton; build produces `dist/`.

---

## MVP-1 — Session scanning + manifest

- [ ] Implement Codex home resolution order:
  - [ ] `--codex-home`
  - [ ] `process.env.CODEX_HOME`
  - [ ] default to `~/.codex`
- [ ] Implement year filtering (`--years 2025,2026` default).
- [ ] Implement file discovery for `sessions/YYYY/MM/DD/rollout-*.jsonl` (glob/walk; prefer `tinyglobby` or `fast-glob`).
- [ ] Produce a deterministic manifest entry per rollout file:
  - [ ] absolute path
  - [ ] path relative to Codex home
  - [ ] size
  - [ ] mtime
  - [ ] inferred date from directory structure
  - [ ] stable session identifier strategy documented in code
- [ ] Add `scan` command that prints:
  - [ ] total matching files found
  - [ ] how many are new/changed vs cache (when cache exists)
  - [ ] a short summary of paths (with an option `--list` for full output)

**Definition of done:** `scan` produces a correct count + stable manifest from a real `~/.codex/sessions` tree.

---

## MVP-2 — Cache foundation (JSON files default)

- [ ] Decide cache backend (default: file-based JSON); document rationale.
- [ ] Create cache directory under `${CODEX_HOME}/skill-extractor/`.
- [ ] Implement schema versioning/migrations strategy for cache.
- [ ] Set up runtime validation for cached objects (prefer TypeBox + Ajv so TS types + JSON Schema stay aligned).
- [ ] Store the rollout file manifest in cache keyed by a change detector (tuple or hash).
- [ ] Implement “new or changed rollout files” detection.
- [ ] Ensure rerun is incremental (skip unchanged files).
- [ ] Add a `cache:reset` or `--reset-cache` option (safe, explicit).
- [ ] Implement a simple JSON cache layout:
  - [ ] `cache/meta.json` (schema + generator versions)
  - [ ] `cache/manifest.json` (rollout file manifest)
  - [ ] `cache/digests/*.json`
  - [ ] `cache/candidates/*.json`
  - [ ] `cache/clusters/*.json`
- [ ] Write cache files atomically (tmp file + rename) to avoid corruption on crash.
- [ ] Prefer per-object JSON files over JSONL (JSONL requires index/compaction for updates).
- [ ] Optional: add small index files for fast listing (so UI doesn’t scan every object).
- [ ] Optional: define a `CacheBackend` interface so SQLite/DuckDB can be added later without rewriting the pipeline.

**Definition of done:** Second run of `scan` is significantly faster and reports `0` new/changed when nothing changed.

---

## MVP-3 — JSONL streaming parser → `SessionDigest`

- [ ] Implement a streaming JSONL reader (line-by-line, no whole-file load).
- [ ] Define typed events and a resilient parse strategy:
  - [ ] handle invalid JSON lines gracefully (count + warn; do not crash unless configured)
  - [ ] handle unexpectedly large lines (truncate safely for summaries)
- [ ] Implement thin extraction to `SessionDigest`:
  - [ ] user prompts
  - [ ] assistant summaries (if present / derivable from event types)
  - [ ] assistant plan text (if present)
  - [ ] tool call summaries (tool, command, exit code, trimmed output)
  - [ ] token usage totals when available
- [ ] Extract working directory (if present in environment context).
- [ ] Persist `SessionDigest` in cache per rollout file.
- [ ] Add redaction pass before persistence and/or before LLM calls (document chosen point):
  - [ ] API keys and common secret patterns
  - [ ] emails
  - [ ] obvious credential-like env var dumps
  - [ ] optional: URLs/domains, controlled by flag

**Definition of done:** A sampled set of sessions produces stable digests; rerun yields identical digests for unchanged logs.

---

## MVP-4 — Candidate discovery (heuristics-only) → `Candidate`

- [ ] Implement candidate object model (`Candidate`) and persistence.
- [ ] Implement heuristics detectors (each adds evidence + signals):
  - [ ] repeated prompt template detection (prompt-likeness)
  - [ ] “user taught the agent” detection (skill-likeness)
  - [ ] tool-heavy workflow detection (skill-likeness)
  - [ ] high-effort session detection (turn count / token usage / duration)
  - [ ] success confirmation detection (“that works”, etc.)
- [ ] Implement scoring + ranking across candidates.
- [ ] Implement candidate evidence excerpt extraction:
  - [ ] short excerpts (bounded length)
  - [ ] include a `position` within the session
- [ ] Add `candidates` command:
  - [ ] prints totals + top-N candidates with “why detected” signals
  - [ ] optionally outputs JSON report to disk (`--out report.json`)

**Definition of done:** On real sessions, candidates look plausible and are supported by readable evidence excerpts.

---

## MVP-5 — Engine integration (Codex) + structured canonicalization

- [ ] Implement engine abstraction with two backends:
  - [ ] `sdk` backend (primary; `@openai/codex-sdk`)
  - [ ] `app-server` backend (optional; experimental)
- [ ] Default `--engine` to `sdk` and keep `app-server` opt-in.
- [ ] Implement model selection flags (`--model`, `--reasoning-effort`) and propagate to engine.
- [ ] Implement token-saving input builder:
  - [ ] include 1–5 evidence snippets
  - [ ] include a small surrounding window from `SessionDigest`
  - [ ] include heuristic signals and counts
- [ ] Define a structured output schema for canonicalization (JSON), at least:
  - [ ] classify: `skill | prompt | skip`
  - [ ] canonical intent statement
  - [ ] draft name + description
  - [ ] trigger hints
  - [ ] inputs/outputs
  - [ ] limitations/warnings
- [ ] Validate structured outputs (schema validation) and handle failures:
  - [ ] retry strategy (bounded)
  - [ ] fall back to “skip” with diagnostics when unrecoverable
- [ ] Persist canonical results per candidate and/or per cluster pre-group.

**Definition of done:** A small batch run produces canonical JSON results deterministically enough to drive clustering/UI.

---

## MVP-6 — Similarity clustering + dedupe → `Cluster`

- [ ] Implement local similarity pre-clustering:
  - [ ] title token overlap + n-gram hashes (cheap baseline)
  - [ ] optional: embeddings hook (feature-flagged)
- [ ] Implement cluster materialization:
  - [ ] `Cluster` object with canonical summary
  - [ ] member candidate IDs
  - [ ] aggregated evidence and stats (session count, member count)
- [ ] Implement optional Codex refinement step per rough cluster:
  - [ ] merge decisions
  - [ ] suggested merged canonical skill/prompt
  - [ ] suggested differentiation when not merged
- [ ] Persist clusters in cache.
- [ ] Add `clusters` command:
  - [ ] list clusters sorted by value/confidence
  - [ ] show evidence snippets and why-clustered summary

**Definition of done:** Clusters reduce obvious duplicates without merging unrelated behaviors.

---

## MVP-7 — Interactive TUI (human-in-the-loop selection)

- [ ] Implement interactive flow:
  - [ ] scan summary screen (counts + new/changed)
  - [ ] cluster list with filtering/search
  - [ ] per-cluster detail view (evidence + canonical intent + signals)
- [ ] Implement per-cluster decisions:
  - [ ] generate skill
  - [ ] generate prompt
  - [ ] skip
  - [ ] merge with another cluster (or mark “merge later”)
  - [ ] edit (name/description/trigger hints)
- [ ] Implement install location choices:
  - [ ] skill: repo-scoped `.codex/skills/...` vs user-scoped `~/.codex/skills/...`
  - [ ] prompt: `~/.codex/prompts/<name>.md`
- [ ] Persist decisions to cache so reruns resume.

**Definition of done:** A user can select a subset, edit fields, and proceed to generation without manual file edits.

---

## MVP-8 — Skill generation (`SKILL.md`) + validation + install

- [ ] Implement output generator for repo-scoped and user-scoped skills:
  - [ ] `.codex/skills/<skill-name>/SKILL.md`
  - [ ] `~/.codex/skills/<skill-name>/SKILL.md`
- [ ] Enforce YAML front matter requirements:
  - [ ] `name` ≤ 100 chars, single-line
  - [ ] `description` ≤ 500 chars, single-line
  - [ ] deterministic formatting (stable key order)
- [ ] Use `yaml` for parsing/printing front matter deterministically (avoid hand-rolled YAML).
- [ ] Implement optional directories if needed:
  - [ ] `scripts/`
  - [ ] `references/`
  - [ ] `assets/`
- [ ] Add provenance metadata (extra YAML keys or a JSON sidecar).
- [ ] Implement a linter that fails fast for malformed skills:
  - [ ] multiline YAML values
  - [ ] missing `---` delimiters
  - [ ] invalid UTF-8
  - [ ] symlink checks (reject/skip)
- [ ] Implement “safe write” behavior:
  - [ ] write to temp directory
  - [ ] validate
  - [ ] atomic move into final location
- [ ] Implement conflict resolution options:
  - [ ] overwrite
  - [ ] rename (`-v2`)
  - [ ] merge into existing (can be a later MVP if complex)
  - [ ] skip
- [ ] Print clear post-install instructions (restart/reload Codex).

**Definition of done:** Selecting “generate skill” creates valid on-disk skills that Codex can load after restart.

---

## MVP-9 — Prompt generation (custom prompts)

- [ ] Implement prompt generator:
  - [ ] write to `~/.codex/prompts/<prompt-name>.md`
  - [ ] include YAML front matter (`description`, optional `argument-hint`)
  - [ ] include body template with placeholders
- [ ] Enforce “top-level only” constraint (no directories).
- [ ] Implement conflict resolution (overwrite/rename/skip).
- [ ] Print invocation help (`/prompts:<name>` + restart note).

**Definition of done:** Selecting “generate prompt” produces a usable prompt file visible in Codex after restart.

---

## MVP-10 — End-to-end run (“default” command)

- [ ] Add a top-level command (e.g., `run`) that executes the full pipeline:
  - [ ] scan → digest → candidates → canonicalize → cluster → interactive UI → generate/install
- [ ] Add `--dry-run` mode that never writes skills/prompts.
- [ ] Add `--max-sessions` and `--max-tokens` guardrails.
- [ ] Add deterministic reporting output (e.g., `${CODEX_HOME}/skill-extractor/reports/...`).

**Definition of done:** Running `npx codex-skill-extractor` completes an end-to-end experience for a small sample.

---

## MVP-11 — Quality checks + evaluation loop (optional but recommended)

- [ ] Implement deterministic preflight validations before writing outputs.
- [ ] Implement optional “does this trigger” evaluation:
  - [ ] generate a small prompt per skill
  - [ ] run Codex with skills enabled (engine choice)
  - [ ] detect whether the skill was selected/used (best-effort)
- [ ] Record evaluation outcomes to cache for ranking.

**Definition of done:** You can run a validation mode that provides confidence the generated skills are actually used.

---

## MVP-12 — Privacy + safety hardening

- [ ] Ensure default behavior is local-only (except the Codex calls you explicitly run).
- [ ] Expand redaction options + toggles (`--redact-secrets` on/off; include/exclude patterns).
- [ ] Add ignore rules:
  - [ ] skip sessions from certain working directories
  - [ ] skip sessions matching content patterns
- [ ] Add a README section explaining:
  - [ ] what files are read
  - [ ] what is sent to Codex
  - [ ] how to control redaction/ignores

**Definition of done:** A cautious user can run safely without accidentally sending secrets or irrelevant sessions.

---

## MVP-13 — Polish + release readiness

- [ ] Add concise README usage examples (scan, run, dry-run, install targets).
- [ ] Add error handling that prints actionable next steps (not stack traces by default).
- [ ] Add basic telemetry-free “diagnostics bundle” output (optional) for bug reports.
- [ ] Ensure package `files` whitelist is correct for publish.
- [ ] Verify on a clean machine-like environment:
  - [ ] install from local tarball
  - [ ] run `npx` entrypoint
  - [ ] create cache and generate outputs

**Definition of done:** You can publish, and a new user can follow README to get value quickly.

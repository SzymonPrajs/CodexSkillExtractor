# CodexSkillExtractor — Implementation Checklist

Use this as the “source of truth” for implementation progress.

- Tick items as they are implemented.
- Prefer small commits that correspond to one MVP or a coherent subset of one MVP.
- If a checklist item changes scope, update this checklist and `PLAN.md` together.

---

## MVP-0 — Repo bootstrap + packaging (run via `npx`)

- [x] Choose baseline Node version policy (Node 20+ minimum; recommend current Active LTS), document it in `package.json` + README.
- [x] Initialize npm package metadata (`name`, `version`, `license`, `repository`, `bin`).
- [x] Add TypeScript toolchain (`typescript`, `tsx` for dev, `tsup`/`tsc` for build) and a NodeNext/ESM-compatible `tsconfig.json`.
- [x] Create entrypoint CLI (`src/cli.ts`) and a build output target (`dist/cli.js`).
- [x] Wire `"bin"` to the compiled entrypoint and verify `npx`/local `npm link` execution works.
- [x] Add basic logging utility (levels: `info/warn/error/debug`) and a `--verbose` flag.
- [x] Add a help screen and version flag (`--help`, `--version`).
- [x] Add a “self-check” command (`scan --self-check` or `doctor`) that validates:
  - [x] Codex home resolution works
  - [x] sessions directory exists
  - [x] `codex` binary is available (or show actionable error)
  - [x] basic filesystem permissions are OK for cache/output directories
- [x] Add minimal scripts:
  - [x] `npm run build`
  - [x] `npm run typecheck`
  - [x] `npm run lint` (only if you choose to set up linting; keep it minimal)

**Definition of done:** `npx codex-skill-extractor --help` runs and shows a coherent CLI skeleton; build produces `dist/`.

---

## MVP-1 — Session scanning + manifest

- [x] Implement Codex home resolution order:
  - [x] `--codex-home`
  - [x] `process.env.CODEX_HOME`
  - [x] default to `~/.codex`
- [x] Implement year filtering (`--years 2025,2026` default).
- [x] Implement file discovery for `sessions/YYYY/MM/DD/rollout-*.jsonl` (glob/walk; prefer `tinyglobby` or `fast-glob`).
- [x] Produce a deterministic manifest entry per rollout file:
  - [x] absolute path
  - [x] path relative to Codex home
  - [x] size
  - [x] mtime
  - [x] inferred date from directory structure
  - [x] stable session identifier strategy documented in code
- [x] Add `scan` command that prints:
  - [x] total matching files found
  - [x] how many are new/changed vs cache (when cache exists)
  - [x] a short summary of paths (with an option `--list` for full output)

**Definition of done:** `scan` produces a correct count + stable manifest from a real `~/.codex/sessions` tree.

---

## MVP-2 — Cache foundation (JSON files default)

- [x] Decide cache backend (default: file-based JSON); document rationale.
- [x] Create cache directory under `${STATE_DIR}` (default: `~/.codex-skill-extractor`).
- [x] Implement schema versioning/migrations strategy for cache.
- [x] Set up runtime validation for cached objects (prefer TypeBox + Ajv so TS types + JSON Schema stay aligned).
- [x] Store the rollout file manifest in cache keyed by a change detector (tuple or hash).
- [x] Implement “new or changed rollout files” detection.
- [x] Ensure rerun is incremental (skip unchanged files).
- [x] Add a `cache:reset` or `--reset-cache` option (safe, explicit).
- [x] Implement a simple JSON cache layout:
  - [x] `cache/meta.json` (schema + generator versions)
  - [x] `cache/manifest.json` (rollout file manifest)
  - [x] `cache/digests/*.json`
  - [x] `cache/candidates/*.json`
  - [x] `cache/clusters/*.json`
- [x] Write cache files atomically (tmp file + rename) to avoid corruption on crash.
- [x] Prefer per-object JSON files over JSONL (JSONL requires index/compaction for updates).
- [x] Optional: add small index files for fast listing (so UI doesn’t scan every object).
- [x] Optional: define a `CacheBackend` interface so SQLite/DuckDB can be added later without rewriting the pipeline.

**Definition of done:** Second run of `scan` is significantly faster and reports `0` new/changed when nothing changed.

---

## MVP-3 — JSONL streaming parser → `SessionDigest`

- [x] Implement a streaming JSONL reader (line-by-line, no whole-file load).
- [x] Define typed events and a resilient parse strategy:
  - [x] handle invalid JSON lines gracefully (count + warn; do not crash unless configured)
  - [x] handle unexpectedly large lines (truncate safely for summaries)
- [x] Implement thin extraction to `SessionDigest`:
  - [x] user prompts
  - [x] assistant summaries (if present / derivable from event types)
  - [x] assistant plan text (if present)
  - [x] tool call summaries (tool, command, exit code, trimmed output)
  - [x] token usage totals when available
- [x] Extract working directory (if present in environment context).
- [x] Persist `SessionDigest` in cache per rollout file.
- [x] Add redaction pass before persistence and/or before LLM calls (document chosen point):
  - [x] API keys and common secret patterns
  - [x] emails
  - [x] obvious credential-like env var dumps
  - [x] optional: URLs/domains, controlled by flag

**Definition of done:** A sampled set of sessions produces stable digests; rerun yields identical digests for unchanged logs.

---

## MVP-4 — Synopsis builder (noise stripping) → `SessionSynopsis`

- [x] Build `SessionSynopsis` from each `SessionDigest`:
  - [x] keep user inputs
  - [x] split sessions into request-level `requests[]` (one per user message) with stable `requestId`s (no “first N prompts” policy)
  - [x] keep per-request assistant outcomes as follow-up context (not primary mining input)
  - [x] keep a minimal per-request tool trace (filtered/sanitized; outputs stripped; `apply_patch` excluded by default; filter editable in code)
  - [x] keep final assistant outcome (last message/summary)
  - [x] include lightweight counts (turns, tool calls, images) when present
  - [x] include token totals when present
- [x] Strip obvious noise before packet mining:
  - [x] environment boilerplate
  - [x] patch hunks
  - [x] tool outputs / logs
  - [x] large code blocks
- [x] Persist `SessionSynopsis` in cache and reuse on reruns (index + options hash).

**Definition of done:** Synopses are readable, small, stable; redactions are recorded.

---

## MVP-5 — Corpus packets + Codex mining (map) → `Candidate`

- [x] Packetize synopses into a small number of `CorpusPacket`s sized for context.
- [x] Packetize at the request level (`## Request <requestId>`), omitting workdir/repo identity and omitting outcomes by default.
- [x] Persist packet contents + metadata on disk and reuse on reruns (index + options hash).
- [x] Use Codex SDK only (`@openai/codex-sdk`) with structured output (`json_schema`).
- [x] Externalize prompts to files under `src/prompts/` and copy into `dist/` on build.
- [x] Mining prompts enforce transferability + short titles (1–3 words), and use `requestId` in `contextRequests` for deep dives.
- [x] Mine candidates per packet (map step) and cache per-packet results:
  - [x] candidate classification (`skill|prompt|skip`)
  - [x] title/description/intent/trigger hints
  - [x] supporting sessions + evidence quotes
- [x] Mining cache invalidates on prompt/model changes (options hash includes prompt file hashes), so reruns don’t require `--reset-cache` for prompt edits.
- [x] Implement deep-dive refinement using bounded excerpts around the specific `requestId` (previous user + previous outcome, user message, tools, assistant outcome), not a session tail.
- [ ] Add an in-repo “good vs bad” examples + rubric file and iterate mining prompts (`mining_map/refine/reduce`) against it.
- [x] Persist `Candidate` objects and a mining index including LLM usage.

**Definition of done:** Default run mines candidates with O(packets) model calls, producing a stable cached candidate set.

---

## MVP-6 — Codex reduce step → `Cluster`

- [x] Consolidate candidates into clusters via a single reduce call (structured output).
- [x] Reduce prompt enforces short canonical titles (1–3 words) and crisp 1-sentence descriptions; project-specific clusters are marked `skip`.
- [x] Materialize `Cluster` objects:
  - [x] canonical summary fields
  - [x] member candidate IDs
  - [x] evidence excerpts + stats
- [x] Cluster cache invalidates on prompt/model changes (options hash), so reruns don’t require `--reset-cache` for prompt edits.
- [x] Support merging clusters in the interactive UI.
- [x] When clusters already exist, allow a fast delta-assign path for small batches of new candidates (fallback to full reduce when changes are large).

**Definition of done:** Clusters are coherent, deduped, and ready for interactive review.

---

## MVP-7 — Interactive TUI (human-in-the-loop selection)

## MVP-7 — Interactive TUI (human-in-the-loop selection)

- [x] Implement interactive flow:
  - [x] scan summary screen (counts + new/changed)
  - [x] cluster list with filtering/search
  - [x] cluster list shows a short description per cluster and supports `esc` to cancel/quit review cleanly
  - [x] per-cluster detail view (evidence + canonical intent + signals)
  - [x] preselect previously chosen clusters and pin them to the top of the list
  - [x] use a fast top-level menu (accept / skip / edit) with an edit submenu and back navigation
- [x] Implement per-cluster decisions:
  - [x] generate skill
  - [x] generate prompt
  - [x] skip
  - [x] merge with another cluster (or mark “merge later”)
  - [x] edit (name/description/trigger hints)
- [x] Auto-suggest skill vs prompt with a brief explanation and allow override (no forced selector).
- [x] Support LLM-based name/description refinement from a short instruction (no manual rewrite required).
- [x] Show similar existing skills (name/description match) during review to help avoid duplicates.
- [x] Implement install location choices:
  - [x] skill: repo-scoped `.codex/skills/...` vs user-scoped `~/.codex/skills/...`
  - [x] prompt: `~/.codex/prompts/<name>.md`
- [x] Persist decisions to cache so reruns resume.

**Definition of done:** A user can select a subset, edit fields, and proceed to generation without manual file edits.

---

## MVP-8 — Skill generation (`SKILL.md`) + validation + install

## MVP-8 — Skill generation (`SKILL.md`) + validation + install

- [x] Implement output generator for repo-scoped and user-scoped skills:
  - [x] `.codex/skills/<skill-name>/SKILL.md`
  - [x] `~/.codex/skills/<skill-name>/SKILL.md`
- [x] Enforce YAML front matter requirements:
  - [x] `name` ≤ 100 chars, single-line
  - [x] `description` ≤ 500 chars, single-line
  - [x] deterministic formatting (stable key order)
- [x] Use `yaml` for parsing/printing front matter deterministically (avoid hand-rolled YAML).
- [x] Implement optional directories if needed:
  - [x] `scripts/`
  - [x] `references/`
  - [x] `assets/`
- [x] Add provenance metadata (extra YAML keys or a JSON sidecar).
- [x] Implement a linter that fails fast for malformed skills:
  - [x] multiline YAML values
  - [x] missing `---` delimiters
  - [x] invalid UTF-8
  - [x] symlink checks (reject/skip)
- [x] Implement “safe write” behavior:
  - [x] write to temp directory
  - [x] validate
  - [x] atomic move into final location
- [x] Implement conflict resolution options:
  - [x] overwrite
  - [x] rename (`-v2`)
  - [x] merge into existing (can be a later MVP if complex)
  - [x] skip
- [x] Print clear post-install instructions (restart/reload Codex).
- [x] Codex-assisted SKILL.md drafting mode follows the built-in `skill-creator` rubric (separate model/effort from mining; generation only after user approval).
- [x] Strip whole-file Markdown code fences from Codex outputs before linting/writing (common model behavior).

**Definition of done:** Selecting “generate skill” creates valid on-disk skills that Codex can load after restart.

---

## MVP-9 — Prompt generation (custom prompts)

## MVP-9 — Prompt generation (custom prompts)

- [x] Implement prompt generator:
  - [x] generate via Codex (not a static template)
  - [x] write to `~/.codex/prompts/<prompt-name>.md`
  - [x] include YAML front matter (`description`, optional `argument-hint`)
  - [x] include a reusable prompt body with placeholders
- [x] Strip whole-file Markdown code fences from Codex prompt outputs before validation/writing.
- [x] Enforce “top-level only” constraint (no directories).
- [x] Implement conflict resolution (overwrite/rename/skip).
- [x] Print invocation help (`/prompts:<name>` + restart note).

**Definition of done:** Selecting “generate prompt” produces a usable prompt file visible in Codex after restart.

---

## MVP-10 — End-to-end run (“default” command)

## MVP-10 — End-to-end run (“default” command)

- [x] Add a top-level command (e.g., `run`) that executes the full pipeline:
  - [x] scan → digest → candidates → canonicalize → cluster → interactive UI → generate/install
- [x] Add `--dry-run` mode that never writes skills/prompts.
- [x] Add `--max-sessions` and `--max-tokens` guardrails.
- [x] Add deterministic reporting output (e.g., `${STATE_DIR}/reports/<profile-id>/...`).
- [x] Add a single interactive “do it all” entrypoint command (e.g., `extract_codex_skills`) as the primary UX path, with aliases for `npx` and `npm run`.

**Definition of done:** Running `npx codex-skill-extractor` completes an end-to-end experience for a small sample.

---

## MVP-11 — Quality checks + evaluation loop (optional but recommended)

- [x] Implement deterministic preflight validations before writing outputs.
- [x] Implement optional “does this trigger” evaluation:
  - [x] generate a small prompt per skill
  - [x] run Codex with skills enabled (engine choice)
  - [x] detect whether the skill was selected/used (best-effort)
- [x] Record evaluation outcomes to cache for ranking.

**Definition of done:** You can run a validation mode that provides confidence the generated skills are actually used.

---

## MVP-12 — Privacy + safety hardening

## MVP-12 — Privacy + safety hardening

- [x] Ensure default behavior is local-only (except the Codex calls you explicitly run).
- [x] Expand redaction options + toggles (`--redact-secrets` on/off; include/exclude patterns).
- [x] Add ignore rules:
  - [x] skip sessions from certain working directories
  - [x] skip sessions matching content patterns
- [x] Add a README section explaining:
  - [x] what files are read
  - [x] what is sent to Codex
  - [x] how to control redaction/ignores

**Definition of done:** A cautious user can run safely without accidentally sending secrets or irrelevant sessions.

---

## MVP-13 — Polish + release readiness

## MVP-13 — Polish + release readiness

- [x] Add concise README usage examples (scan, run, dry-run, install targets).
- [x] Add error handling that prints actionable next steps (not stack traces by default).
- [x] Add basic telemetry-free “diagnostics bundle” output (optional) for bug reports.
- [x] Ensure package `files` whitelist is correct for publish.
- [ ] Verify on a clean machine-like environment:
  - [ ] install from local tarball
  - [ ] run `npx` entrypoint
  - [ ] create cache and generate outputs

**Definition of done:** You can publish, and a new user can follow README to get value quickly.

---

## MVP-8 — CLI polish (single command + terminal UX)

- [x] Separate build from `npm run extract_codex_skills` (run dist only).
- [x] Print a friendly message when `dist/` is missing.
- [x] Replace raw JSON logs with a terminal UX header + scan overview + session details.
- [x] Add stage progress indicators (parsing, synopses, packets, mining, consolidation).
- [x] Show estimated token usage during mining/consolidation and suggested titles.
- [x] Add output mode toggles (`--plain`, `--no-ui`, `--json`).

---

## MVP-14 — Codex-first mining pipeline (synopses + corpus packets)

- [x] Add `SessionSynopsis` cache objects:
  - [x] define schema + runtime validation
  - [x] persist under cache (e.g., `cache/synopses/*.json`)
  - [x] build synopses incrementally from `SessionDigest` (or JSONL) without reprocessing unchanged sessions
- [x] Implement synopsis extraction policy (Codex-first inputs):
  - [x] keep all user inputs (bounded by max chars/messages)
  - [x] extract a single “finalOutcome” (prefer explicit summary if present; else last assistant message)
  - [x] include light metadata (workdir, turns/tool/images counts, token totals)
  - [x] record `redactions[]` explaining what was removed
- [x] Implement “noise stripping” heuristics (NOT candidate discovery):
  - [x] drop/compact tool outputs (keep tool + command + status only)
  - [x] drop/compact patch hunks (`apply_patch`) (keep touched paths + short summary)
  - [x] remove repeated environment boilerplate (`<environment_context>`, config echoes)
  - [x] compress large code blocks unless they are the final delivered artifact
- [x] Add `CorpusPacket` cache objects:
  - [x] define schema + runtime validation
  - [x] pack many `SessionSynopsis` into a small number of packets sized to the model context window
  - [x] deterministic packet hashing so only changed packets are re-mined
  - [x] support `md` (default) and `json` packet formats
  - [x] add `--packet-max-tokens` for target packet sizing
- [x] Implement Codex “map step” mining:
  - [x] for each packet, call Codex once to propose candidates (skills/prompts/skip)
  - [x] require structured JSON output with `supportingSessions` + evidence quotes
  - [x] store per-packet mining results in cache (only re-run changed packets)
  - [x] record LLM call counts + tokens used for reporting
- [x] Implement optional deep-dive refinement (only when needed):
  - [x] if a mined candidate requests more context, fetch bounded excerpts from `SessionDigest`
  - [x] re-call Codex to refine that candidate spec (cached)
- [x] Implement Codex “reduce step” consolidation:
  - [x] merge duplicates across packets
  - [x] split overly broad candidates
  - [x] output final clusters (or candidates + cluster ids) ready for UI review
- [x] Migration deliverable:
  - [x] remove “heuristics discover candidates” as the default pipeline
  - [x] keep heuristics only as optional noise filters (feature-flagged)
  - [x] update README/privacy docs to reflect that synopses/packets (not full transcripts) are sent to Codex
- [x] Add new CLI flags from PLAN:
  - [x] `--synopsis-mode outcomes-only|balanced`
  - [x] `--packet-max-tokens <n>`
  - [x] `--packet-format md|json`

**Definition of done:** Running the default command builds synopses + packets and mines candidates with a small number of Codex calls (packetized), producing clusters for interactive review.

---

## MVP-15 — TUI parity with PLAN (synopsis/mining stages)

- [x] Reconcile the current runtime output with the PLAN’s “Terminal UX” spec (choose and document the approach):
  - [x] either update implementation to match PLAN
  - [ ] or update PLAN to match the intentional implementation differences
- [x] Update the stage breakdown to reflect the new Codex-first pipeline:
  - [x] parse sessions -> digests
  - [x] build synopses
  - [x] pack corpus packets
  - [x] mine candidates (per packet)
  - [x] consolidate clusters (reduce step)
  - [x] interactive review + generation
- [x] Show “what is being considered” transparently:
  - [x] list filters applied (what was removed/kept)
  - [x] show how many sessions were scanned vs new/changed vs ignored
  - [x] show how many synopses/packets were built and their estimated token sizes
  - [x] show LLM call counts + tokens used per stage (mining + consolidation)
- [x] Progress UX:
  - [x] packet mining progress bar updates in-place (not line-per-update)
  - [x] show rate + ETA for long-running stages where possible
  - [x] rotate “Suggested now:” titles from the top mined candidates as they emerge
- [x] Output mode correctness:
  - [x] `--json` produces structured machine-readable output and disables animations
  - [x] `--plain` / `--no-ui` disables colors/boxen/spinners cleanly

**Definition of done:** The terminal experience clearly communicates the new synopsis/packet/mining pipeline and stays visually stable (in-place progress) in a typical interactive terminal.

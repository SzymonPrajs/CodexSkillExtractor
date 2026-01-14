# CodexSkillExtractor

Turn your Codex session history into reusable **skills** and **custom prompts** with an interactive CLI.

## Quick start

```bash
npm install
npm run build
npm run extract_codex_skills
```

Or run in dev mode:

```bash
npm run dev -- --help
```

## Single-command run

```bash
npx extract_codex_skills
# or
npm run extract_codex_skills
```


## Commands

- `doctor` — self-check (Codex home, sessions dir, codex binary)
- `scan` — build/refresh manifest of session logs
- `candidates` — extract heuristic candidates from cached digests
- `clusters` — canonicalize + cluster candidates
- `run` — full end-to-end flow with interactive selection
- `feedback <skill> <yes|no>` — record whether a generated skill was helpful

## Key flags

- `--codex-home <path>`: override `~/.codex`
- `--years 2025,2026`: restrict scan years
- `--since/--until`: restrict by date
- `--model <name>` / `--reasoning-effort low|medium|high`
- `--engine sdk|app-server`: default `sdk` (app-server is experimental)
- `--dry-run`: do not write outputs
- `--out <dir>`: write generated artifacts to a staging directory
- `--max-sessions <n>`: limit rollout files processed
- `--max-tokens <n>`: limit token budget for canonicalization
- `--redact-secrets` / `--redact-urls`: control redaction behavior
- `--ignore-path <substr>`: skip rollouts whose path includes substring
- `--ignore-content <regex>`: skip rollouts whose JSONL lines match regex
- `--ignore-workdir <substr>`: skip sessions whose detected working directory matches substring
- `--conflict skip|rename|overwrite|merge`: resolve output conflicts
- `--include-asset-dirs`: create `scripts/`, `references/`, `assets/` in skills
- `--refine-clusters`: run Codex to refine canonical summaries for clusters
- `--use-embeddings`: use a lightweight embedding signature for clustering
- `--evaluate`: run best-effort evaluation of generated skills

## Privacy & safety

This tool reads **local** Codex session logs from your machine. By default it:

- processes sessions **locally** (no network calls except Codex model calls you explicitly trigger)
- redacts common secrets and emails before storing digests
- supports URL redaction with `--redact-urls`
- lets you ignore sessions by path/content/working directory

**What files are read**

- `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`

**What is sent to Codex**

Only the thin digests + brief evidence snippets used for canonicalization/refinement and (optionally) evaluation.

## Outputs

- Skills:
  - repo-scoped: `.codex/skills/<skill-name>/SKILL.md`
  - user-scoped: `~/.codex/skills/<skill-name>/SKILL.md`
- Prompts:
  - `~/.codex/prompts/<prompt-name>.md`
- Cache:
  - `~/.codex/skill-extractor/cache/*`
- Reports:
  - `~/.codex/skill-extractor/reports/run-*.json`

Restart Codex after generating skills or prompts so it picks them up.

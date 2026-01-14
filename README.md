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
- `candidates` — extract heuristic candidates from cached digests (legacy / `--mine-mode hybrid`)
- `clusters` — canonicalize + cluster heuristic candidates (legacy / `--mine-mode hybrid`)
- `run` — full end-to-end flow with interactive selection
- `feedback <skill> <yes|no>` — record whether a generated skill was helpful

## Key flags

- `--codex-home <path>`: override `~/.codex`
- `--state-dir <path>`: where to store cache + reports (default `~/.codex-skill-extractor`)
  - env alternative: `CODEX_SKILL_EXTRACTOR_HOME`
- `--years 2025,2026`: restrict scan years
- `--since/--until`: restrict by date
- `--model <name>` / `--reasoning-effort low|medium|high`
- `--engine sdk|app-server`: default `sdk` (app-server is experimental)
- `--dry-run`: do not write outputs
- `--out <dir>`: write generated artifacts to a staging directory
- `--max-sessions <n>`: limit rollout files processed
- `--max-tokens <n>`: limit token budget for canonicalization
- `--mine-mode codex|hybrid`: default `codex` (Codex-first packet mining vs legacy heuristics pipeline)
- `--synopsis-mode outcomes-only|balanced`: controls how much metadata is included in synopses sent to Codex
- `--packet-max-tokens <n>`: target max tokens per corpus packet
- `--packet-format md|json`: corpus packet format (default `md`)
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
- writes cache + reports to `~/.codex-skill-extractor` (outside `~/.codex`) to keep your Codex home clean

**What files are read**

- `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`

**What is sent to Codex**

By default (`--mine-mode codex`), this tool sends **compressed synopses** (user inputs + final outcomes, with noise stripped) packed into a small number of **corpus packets**. It does **not** send full raw transcripts by default.

If a mined candidate requests more context, an optional deep-dive step may send **bounded excerpts** from the local `SessionDigest` (still redacted).

## Outputs

- Skills:
  - repo-scoped: `.codex/skills/<skill-name>/SKILL.md`
  - user-scoped: `~/.codex/skills/<skill-name>/SKILL.md`
- Prompts:
  - `~/.codex/prompts/<prompt-name>.md`
- Cache:
  - `~/.codex-skill-extractor/cache/<profile-id>/*`
    - `digests/` — `SessionDigest` (thin parsed index)
    - `synopses/` — `SessionSynopsis` (compressed input for mining)
    - `packets/` — `CorpusPacket` content + metadata
    - `mining/` — per-packet mining results + indices
- Reports:
  - `~/.codex-skill-extractor/reports/<profile-id>/run-*.json`

Restart Codex after generating skills or prompts so it picks them up.

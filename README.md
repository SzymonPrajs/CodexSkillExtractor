```text
███████╗██╗  ██╗██╗██╗     ██╗        ███╗   ███╗██████╗
██╔════╝██║ ██╔╝██║██║     ██║        ████╗ ████║██╔══██╗
███████╗█████╔╝ ██║██║     ██║        ██╔████╔██║██║  ██║
╚════██║██╔═██╗ ██║██║     ██║        ██║╚██╔╝██║██║  ██║
███████║██║  ██╗██║███████╗███████╗██╗██║ ╚═╝ ██║██████╔╝
╚══════╝╚═╝  ╚═╝╚═╝╚══════╝╚══════╝╚═╝╚═╝     ╚═╝╚═════╝
                                                
```

# codex-skill-extractor

Turn your Codex session history into reusable **skills** and **custom prompts**.

**v0.1.0** • Node 20+

## Quick start

```bash
npm i -g codex-skill-extractor
codex-skill-extractor
```

## What it does

This CLI mines your local Codex session history and turns repeatable patterns into:

- **Skills** (`SKILL.md`) that Codex can auto-trigger
- **Prompts** you can invoke explicitly

## How it works (high level)

1. Scans your `~/.codex/sessions/...` rollouts
2. Builds compact digests + “synopses” (so it doesn’t ship raw transcripts by default)
3. Uses Codex to **mine** candidate workflows, **cluster** duplicates, and **generate** final artifacts
4. Lets you review the clusters before writing files

Token usage: if you have a lot of history, the mining/clustering/generation passes can easily consume **hundreds of thousands to a couple million tokens**.

## Common commands

```bash
codex-skill-extractor --help
codex-skill-extractor doctor
codex-skill-extractor review
```

## Example skill it can generate

Here’s the kind of thing it can write as a reusable `SKILL.md`:

```md
---
name: plan sync
description: Update all PLAN.md files to match the current repo state and recent commits.
---

# Plan Sync

1) Scan recent commits and note user-visible changes.
2) Find every `PLAN.md` and update status/steps to reflect what’s already done.
3) Keep plans concise; don’t invent work that isn’t in the code or commit history.
4) If anything is ambiguous or risky, ask one clarifying question before editing.
```

## Models & auth

Defaults (override via `--mine`, `--reduce`, `--generate`, `--evaluate-model`):

- Mine: `gpt-5.1-codex-mini-medium`
- Reduce: `gpt-5.1-codex-mini-medium`
- Generate / Evaluate: `gpt-5.2-medium`

This tool runs Codex through `@openai/codex-sdk`, using the Codex account/subscription you already have configured (typically via your local Codex login).

## Notes

- Reads local Codex sessions from `~/.codex/sessions/...`
- Writes cache/reports to `~/.codex-skill-extractor` (override with `--state-dir` or `CODEX_SKILL_EXTRACTOR_HOME`)
- Use `--dry-run` to preview without writing skills/prompts

## Development

```bash
npm install
npm run build
npm run dev -- --help
```

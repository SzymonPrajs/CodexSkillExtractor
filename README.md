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

## Common commands

```bash
codex-skill-extractor --help
codex-skill-extractor doctor
codex-skill-extractor review
```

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

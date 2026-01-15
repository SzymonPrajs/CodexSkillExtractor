---
name: plan-stewardship
description: Refresh and synchronize roadmap, plan, stage/milestone, review, and checklist Markdown when phases/stages/milestones change or when planning docs (e.g., PLAN.md/AGENTS.md) are updated, so documents reflect the latest code, tests, decisions, and current status. Use when asked to update a phase/stage, revise a roadmap, review or reconcile plan/checklist docs, capture deltas after implementation/testing, or keep planning/thesis/review documents consistent without doing implementation work.
---

# Plan Stewardship

## Operating rules

- Do not implement features, refactors, or tests; only update planning/review/checklist documentation.
- Prefer minimal, surgical edits that reduce drift and ambiguity.
- Preserve the project’s existing terminology, status labels, and formatting conventions.

## Inputs to gather (read-only)

- The primary plan/roadmap file(s) (e.g., `PLAN.md`, `ROADMAP.md`, stage files).
- Stage/phase milestone docs and any task checklists.
- Governance or guidance docs (e.g., `AGENTS.md`, contribution/process notes).
- Latest implementation/testing notes (PR notes, changelogs, test output summaries, release notes, or the user’s summary).

If any input is missing, ask for the smallest missing artifact(s) or a brief authoritative summary (what changed, why, and what is now true).

## Workflow

1. Identify the triggering change
   - Determine whether this is a phase/stage shift, milestone reprioritization, scope change, dependency change, or status update.
   - Pin the “source of truth” for current reality (code/test outcomes, decisions, shipped status).

2. Inventory plan surfaces
   - List each planning/review/checklist document that can become stale.
   - Note duplicated information (milestones repeated in multiple files) and decide which file owns each fact.

3. Reconcile reality vs. docs
   - For each stage/milestone, verify: scope, deliverables, acceptance criteria, dependencies, and current status.
   - Mark contradictions explicitly and resolve them by updating docs to match current reality.

4. Update roadmap and stage documents
   - Rewrite milestone goals in outcome terms (what “done” means).
   - Align task lists to deliverables; remove dead tasks; add missing tasks implied by current scope.
   - Update dependencies and ordering when milestones shift.

5. Refresh checklists and statuses
   - Ensure each checklist item has a clear verb, owner/area (if used), and an unambiguous status.
   - Normalize statuses using the project’s existing scheme; if none exists, use: `Not started`, `In progress`, `Blocked`, `Done`, `Dropped`.
   - For `Blocked`, record the blocking reason and the unblock condition.

6. Capture deltas and follow-ups
   - Add a short “Delta” section where the project expects it (or the nearest equivalent).
   - Record: what changed, why, and what to do next.
   - Convert open questions into explicit follow-up tasks.

7. Consistency pass
   - Ensure milestone numbering/naming matches everywhere.
   - Ensure links between docs are valid and point to the current stage names/files.
   - Ensure dates/estimates (if used) are updated or removed if no longer meaningful.
   - Remove stale “TBD” text that is now decided, and add “TBD” only when genuinely unknown.

## Decision-making (interactive)

- When tradeoffs exist (scope cuts, reorderings, status interpretation), ask 1–3 targeted questions and propose a default.
- If an interactive planning workflow/tool is available in the environment, use it to structure decisions; otherwise, present a brief options list and request confirmation.

## Output expectations

- Update the relevant planning docs so they are mutually consistent and match current reality.
- Include a concise change summary inside the docs (e.g., “Delta/Changelog/Notes” section) containing:
  - `Changed`: milestone/stage edits and checklist movements
  - `Added`: new tasks/risks/dependencies
  - `Removed`: dropped tasks/superseded plans
  - `Next`: the immediate follow-up items

## Guardrails

- Do not introduce new process frameworks unless requested.
- Do not add backward-compatibility plans or fallbacks unless the plan explicitly requires them.
- Do not claim completion without evidence (tests run, artifacts produced, decision recorded); instead, mark as `In progress` or `Blocked` with the missing evidence noted.

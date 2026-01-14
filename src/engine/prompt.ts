import type { HeuristicCandidate, SessionDigest } from "../shared/schema.js";
import { renderPromptFile } from "../shared/promptFiles.js";

export function buildCanonicalizationPrompt(candidate: HeuristicCandidate, context?: { digest?: SessionDigest }): string {
  const evidence = candidate.evidence
    .map((ev, i) => `(${i + 1}) [session ${ev.sessionId}] ${ev.excerpt}`)
    .join("\n");
  const digestWindow = context?.digest
    ? context.digest.items
        .slice(0, 8)
        .map((item) => `${item.kind}: ${"text" in item ? item.text : item.summary}`)
        .join("\n")
    : "";

  return renderPromptFile("canonicalize.md", {
    KIND_HINT: String(candidate.kindHint || ""),
    TITLE_HINT: String(candidate.titleHint || ""),
    SIGNALS_JSON: JSON.stringify(candidate.signals ?? {}),
    EVIDENCE_BLOCK: evidence || "(none)",
    DIGEST_WINDOW: digestWindow || "(none)"
  });
}

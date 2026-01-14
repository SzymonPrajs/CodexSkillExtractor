import type { HeuristicCandidate, SessionDigest } from "../shared/schema.js";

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

  return `You are helping create reusable Codex skills or prompts.\n\nCandidate:\n- kindHint: ${candidate.kindHint}\n- titleHint: ${candidate.titleHint}\n- signals: ${JSON.stringify(candidate.signals)}\n\nEvidence:\n${evidence}\n\nContext (thin digest):\n${digestWindow}\n\nReturn ONLY valid JSON with this shape:\n{\n  \"classification\": \"skill\" | \"prompt\" | \"skip\",\n  \"title\": string,\n  \"description\": string,\n  \"intent\": string,\n  \"triggerHints\": string[],\n  \"inputs\": string[],\n  \"outputs\": string[],\n  \"limitations\": string[]\n}\n\nIf you are unsure, choose \"skip\". Keep title and description short and discriminative.`;
}

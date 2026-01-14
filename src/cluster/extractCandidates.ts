import { sha1 } from "../shared/hash.js";
import type { SessionDigest, HeuristicCandidate } from "../shared/schema.js";

const SUCCESS_PATTERNS = [/\bthanks\b/i, /\bworks\b/i, /\bperfect\b/i, /\bthat helps\b/i];

function normalizePrompt(text: string): string {
  return text
    .toLowerCase()
    .replace(/"[^"]+"/g, "<str>")
    .replace(/\d+/g, "<num>")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTitle(text: string): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  return cleaned.length > 80 ? `${cleaned.slice(0, 80)}…` : cleaned;
}

function calcUserTaughtScore(text: string): number {
  let score = 0;
  const lower = text.toLowerCase();
  if (lower.includes("step") || lower.includes("steps")) score += 1;
  if (lower.includes("must") || lower.includes("should") || lower.includes("always") || lower.includes("never")) score += 1;
  if (lower.includes("do not") || lower.includes("don't")) score += 1;
  if (text.split("\n").some((line) => line.trim().startsWith("- ") || line.trim().match(/^\d+\./))) score += 1;
  if (text.length > 400) score += 1;
  return score;
}

function hasSuccessSignal(text: string): boolean {
  return SUCCESS_PATTERNS.some((re) => re.test(text));
}

export function extractCandidates(digests: SessionDigest[]): HeuristicCandidate[] {
  const candidates: HeuristicCandidate[] = [];
  const templateMap = new Map<string, Array<{ digest: SessionDigest; text: string; position: number }>>();

  for (const digest of digests) {
    digest.items.forEach((item, idx) => {
      if (item.kind !== "user_prompt") return;
      const norm = normalizePrompt(item.text);
      if (!templateMap.has(norm)) templateMap.set(norm, []);
      templateMap.get(norm)!.push({ digest, text: item.text, position: idx });
    });
  }

  for (const [norm, occurrences] of templateMap) {
    if (occurrences.length < 2) continue;
    const titleHint = `Repeated prompt: ${extractTitle(occurrences[0]!.text)}`;
    const evidence = occurrences.slice(0, 5).map((occ) => ({
      sessionId: occ.digest.sessionId,
      rolloutPath: occ.digest.rolloutPath,
      excerpt: extractTitle(occ.text),
      position: occ.position
    }));
    const candidateId = sha1(`prompt:${norm}:${occurrences[0]!.digest.sessionId}`);
    candidates.push({
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      candidateId,
      kindHint: "prompt",
      titleHint,
      evidence,
      signals: {
        repeatedLanguageScore: occurrences.length,
        longBackAndForthScore: 0,
        toolHeavyScore: 0,
        userTaughtItScore: 0,
        successSignalScore: 0
      }
    });
  }

  for (const digest of digests) {
    const userPrompts = digest.items.filter((i) => i.kind === "user_prompt");
    const toolCalls = digest.items.filter((i) => i.kind === "tool_call");
    const longBackAndForthScore = digest.items.length > 20 ? 1 : 0;
    const toolHeavyScore = toolCalls.length >= 3 ? 1 + Math.min(3, toolCalls.length / 3) : 0;

    userPrompts.forEach((prompt, idx) => {
      const userTaughtScore = calcUserTaughtScore(prompt.text);
      const successScore = hasSuccessSignal(prompt.text) ? 1 : 0;
      if (userTaughtScore <= 0 && successScore <= 0) return;
      const titleHint = `Guided workflow: ${extractTitle(prompt.text)}`;
      const candidateId = sha1(`skill:${digest.sessionId}:${idx}:${titleHint}`);
      candidates.push({
        schemaVersion: 1,
        createdAt: new Date().toISOString(),
        candidateId,
        kindHint: "skill",
        titleHint,
        evidence: [{
          sessionId: digest.sessionId,
          rolloutPath: digest.rolloutPath,
          excerpt: extractTitle(prompt.text),
          position: idx
        }],
        signals: {
          repeatedLanguageScore: 0,
          longBackAndForthScore,
          toolHeavyScore,
          userTaughtItScore: userTaughtScore,
          successSignalScore: successScore
        }
      });
    });

    if (toolCalls.length >= 3) {
      const toolName = toolCalls[0]?.tool ?? "tools";
      const titleHint = `Tool workflow: ${toolName}`;
      const candidateId = sha1(`tool:${digest.sessionId}:${toolName}`);
      candidates.push({
        schemaVersion: 1,
        createdAt: new Date().toISOString(),
        candidateId,
        kindHint: "skill",
        titleHint,
        evidence: toolCalls.slice(0, 3).map((call, idx) => ({
          sessionId: digest.sessionId,
          rolloutPath: digest.rolloutPath,
          excerpt: call.summary,
          position: idx
        })),
        signals: {
          repeatedLanguageScore: 0,
          longBackAndForthScore,
          toolHeavyScore,
          userTaughtItScore: 0,
          successSignalScore: 0
        }
      });
    }

    if (digest.items.length >= 25) {
      const firstPrompt = userPrompts[0]?.text || "Long session";
      const titleHint = `High-effort session: ${extractTitle(firstPrompt)}`;
      const candidateId = sha1(`effort:${digest.sessionId}`);
      candidates.push({
        schemaVersion: 1,
        createdAt: new Date().toISOString(),
        candidateId,
        kindHint: "unknown",
        titleHint,
        evidence: [{
          sessionId: digest.sessionId,
          rolloutPath: digest.rolloutPath,
          excerpt: extractTitle(firstPrompt),
          position: 0
        }],
        signals: {
          repeatedLanguageScore: 0,
          longBackAndForthScore: 1,
          toolHeavyScore,
          userTaughtItScore: 0,
          successSignalScore: 0
        }
      });
    }
  }

  const deduped = new Map<string, HeuristicCandidate>();
  for (const cand of candidates) {
    if (!deduped.has(cand.candidateId)) deduped.set(cand.candidateId, cand);
  }
  return Array.from(deduped.values());
}

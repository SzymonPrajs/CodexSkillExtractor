import type { SessionDigest, SessionSynopsis } from "../shared/schema.js";

export type SynopsisMode = "outcomes-only" | "balanced";

export type BuildSynopsisOptions = {
  mode: SynopsisMode;
};

const MAX_USER_INPUTS = 20;
const MAX_USER_CHARS = 24_000;
const MAX_OUTCOME_CHARS = 16_000;

type RedactionKind =
  | "env_boilerplate"
  | "patch_hunks"
  | "tool_output_blobs"
  | "large_code_blocks"
  | "pino_logs";

function stripEnvironmentContext(text: string): { text: string; redacted: boolean } {
  let next = text;
  const before = next;
  next = next.replace(/<environment_context>[\s\S]*?<\/environment_context>/gi, "").trim();
  return { text: next, redacted: next !== before };
}

function stripPinoLogs(text: string): { text: string; redacted: boolean } {
  const lines = text.split("\n");
  const kept: string[] = [];
  let removed = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("{") && trimmed.endsWith("}") && trimmed.includes("\"level\"") && trimmed.includes("\"msg\"")) {
      removed = true;
      continue;
    }
    kept.push(line);
  }
  return { text: kept.join("\n").trim(), redacted: removed };
}

function extractTouchedPathsFromApplyPatch(patch: string): string[] {
  const paths = new Set<string>();
  for (const line of patch.split("\n")) {
    const add = line.match(/^\*{3} Add File:\s+(.+)\s*$/);
    const update = line.match(/^\*{3} Update File:\s+(.+)\s*$/);
    const del = line.match(/^\*{3} Delete File:\s+(.+)\s*$/);
    const move = line.match(/^\*{3} Move to:\s+(.+)\s*$/);
    const found = add?.[1] || update?.[1] || del?.[1] || move?.[1];
    if (found) paths.add(found.trim());
  }
  return Array.from(paths);
}

function compactApplyPatchBlocks(text: string): { text: string; redacted: boolean } {
  if (!text.includes("*** Begin Patch")) return { text, redacted: false };
  let redacted = false;
  const next = text.replace(/\*{3} Begin Patch[\s\S]*?\*{3} End Patch/gi, (match) => {
    redacted = true;
    const touched = extractTouchedPathsFromApplyPatch(match);
    const suffix = touched.length ? `: ${touched.slice(0, 6).join(", ")}${touched.length > 6 ? ", …" : ""}` : "";
    return `[patch omitted${suffix}]`;
  });
  return { text: next.trim(), redacted };
}

function compactCodeFences(text: string): { text: string; redacted: boolean } {
  let redacted = false;
  const next = text.replace(/```[\s\S]*?```/g, (block) => {
    const lines = block.split("\n").length;
    if (block.length <= 1200 && lines <= 40) return block;
    redacted = true;
    return `\`\`\`\n[code omitted: ${lines} lines]\n\`\`\``;
  });
  return { text: next.trim(), redacted };
}

function compactLongBlobs(text: string): { text: string; redacted: boolean } {
  const max = 6000;
  if (text.length <= max) return { text, redacted: false };
  return { text: `${text.slice(0, max)}\n[...omitted...]`, redacted: true };
}

function normalizeWhitespace(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
}

function applyNoiseFilters(text: string): { text: string; redactions: RedactionKind[] } {
  let next = text;
  const redactions: RedactionKind[] = [];

  const env = stripEnvironmentContext(next);
  if (env.redacted) redactions.push("env_boilerplate");
  next = env.text;

  const pino = stripPinoLogs(next);
  if (pino.redacted) redactions.push("pino_logs");
  next = pino.text;

  const patch = compactApplyPatchBlocks(next);
  if (patch.redacted) redactions.push("patch_hunks");
  next = patch.text;

  const code = compactCodeFences(next);
  if (code.redacted) redactions.push("large_code_blocks");
  next = code.text;

  const blob = compactLongBlobs(next);
  if (blob.redacted) redactions.push("tool_output_blobs");
  next = blob.text;

  next = normalizeWhitespace(next);
  return { text: next, redactions: Array.from(new Set(redactions)) };
}

function truncateByChars(items: string[], maxChars: number): string[] {
  const out: string[] = [];
  let used = 0;
  for (const item of items) {
    if (!item.trim()) continue;
    const next = item.trim();
    const nextLen = next.length + 1;
    if (out.length > 0 && used + nextLen > maxChars) break;
    if (out.length === 0 && next.length > maxChars) {
      out.push(next.slice(0, maxChars));
      break;
    }
    out.push(next);
    used += nextLen;
  }
  return out;
}

function pickFinalOutcome(digest: SessionDigest): string | undefined {
  for (let i = digest.items.length - 1; i >= 0; i -= 1) {
    const item = digest.items[i];
    if (!item) continue;
    if (item.kind === "assistant_summary") return item.text;
  }
  for (let i = digest.items.length - 1; i >= 0; i -= 1) {
    const item = digest.items[i];
    if (!item) continue;
    if (item.kind === "assistant_plan") return item.text;
  }
  return undefined;
}

export function buildSynopsisFromDigest(digest: SessionDigest, options: BuildSynopsisOptions): SessionSynopsis {
  const rawUserInputs = digest.items
    .filter((i) => i.kind === "user_prompt")
    .map((i) => i.text)
    .slice(0, MAX_USER_INPUTS);

  const userFiltered = rawUserInputs.map((text) => applyNoiseFilters(text));
  const userInputs = truncateByChars(userFiltered.map((u) => u.text), MAX_USER_CHARS);

  const outcomeText = pickFinalOutcome(digest);
  const outcomeFiltered = outcomeText ? applyNoiseFilters(outcomeText) : null;
  const finalOutcome = outcomeFiltered?.text
    ? truncateByChars([outcomeFiltered.text], MAX_OUTCOME_CHARS)[0]
    : undefined;

  const redactions = [
    ...userFiltered.flatMap((u) => u.redactions),
    ...(outcomeFiltered?.redactions || [])
  ];

  const synopsis: SessionSynopsis = {
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    sessionId: digest.sessionId,
    date: digest.date,
    rolloutPath: digest.rolloutPath,
    workingDirectory: digest.workingDirectory,
    userInputs
  };

  if (finalOutcome) synopsis.finalOutcome = finalOutcome;

  if (options.mode === "balanced") {
    synopsis.counts = {
      turns: (digest.stats?.userMessages || 0) + (digest.stats?.assistantMessages || 0),
      toolCalls: digest.stats?.toolCalls || 0,
      images: digest.stats?.images || 0
    };
    synopsis.tokens = {
      input: digest.totals?.inputTokens || 0,
      cachedInput: digest.totals?.cachedInputTokens || 0,
      output: digest.totals?.outputTokens || 0,
      reasoning: digest.totals?.reasoningTokens || 0,
      total: digest.totals?.totalTokens || 0
    };
  }

  if (redactions.length) synopsis.redactions = Array.from(new Set(redactions));

  return synopsis;
}

import { Type, Static } from "@sinclair/typebox";
import path from "node:path";
import { sha1 } from "../shared/hash.js";
import { validateOrThrow } from "../shared/validate.js";
import type { Candidate, Cluster, SessionDigest, SessionSynopsis } from "../shared/schema.js";
import { CandidateSchema, ClusterSchema, EvidenceSchema } from "../shared/schema.js";
import type { Engine, EngineUsage } from "./types.js";
import { renderPromptFile } from "../shared/promptFiles.js";
import { sanitizeToolTrace, shouldIncludeToolTrace } from "../parse/toolTrace.js";

function parseJsonSafe(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    const match = text.match(/\{[\s\S]*\}/);
    if (match) return JSON.parse(match[0]);
    throw new Error("Failed to parse JSON from Codex response");
  }
}

function normalizeKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

function mergeUsage(base: EngineUsage | null, incoming: EngineUsage | null): EngineUsage | null {
  if (!base) return incoming;
  if (!incoming) return base;
  return {
    inputTokens: base.inputTokens + incoming.inputTokens,
    cachedInputTokens: base.cachedInputTokens + incoming.cachedInputTokens,
    outputTokens: base.outputTokens + incoming.outputTokens
  };
}

// Note: Codex output schemas (json_schema) require `required` to include *all* properties.
// So fields that are optional in our internal model are represented here as required-but-empty defaults.
export const CandidateDraftSchema = Type.Object({
  classification: Type.Union([Type.Literal("skill"), Type.Literal("prompt"), Type.Literal("skip")]),
  title: Type.String(),
  description: Type.String(),
  intent: Type.String(),
  triggerHints: Type.Array(Type.String()),
  inputs: Type.Array(Type.String()),
  outputs: Type.Array(Type.String()),
  limitations: Type.Array(Type.String()),
  supportingSessions: Type.Array(Type.Object({
    sessionId: Type.String(),
    rolloutPath: Type.String(),
    evidenceQuotes: Type.Array(Type.String())
  }, { additionalProperties: false }), { minItems: 1 }),
  needsMoreContext: Type.Boolean(),
  contextRequests: Type.Array(Type.Object({
    requestId: Type.String(),
    sessionId: Type.String(),
    request: Type.String()
  }, { additionalProperties: false }))
}, { additionalProperties: false });

type CandidateDraft = Static<typeof CandidateDraftSchema>;

const PacketMiningResponseSchema = Type.Object({
  candidates: Type.Array(CandidateDraftSchema)
}, { additionalProperties: false });

type PacketMiningResponse = Static<typeof PacketMiningResponseSchema>;

const ReduceClusterDraftSchema = Type.Object({
  recommendedOutput: Type.Union([Type.Literal("skill"), Type.Literal("prompt"), Type.Literal("skip")]),
  canonical: Type.Object({
    title: Type.String(),
    description: Type.String(),
    intent: Type.String(),
    triggerHints: Type.Array(Type.String()),
    inputs: Type.Array(Type.String()),
    outputs: Type.Array(Type.String()),
    limitations: Type.Array(Type.String())
  }, { additionalProperties: false }),
  memberCandidateIds: Type.Array(Type.String(), { minItems: 1 })
}, { additionalProperties: false });

type ReduceClusterDraft = Static<typeof ReduceClusterDraftSchema>;

const ReduceResponseSchema = Type.Object({
  clusters: Type.Array(ReduceClusterDraftSchema)
}, { additionalProperties: false });

type ReduceResponse = Static<typeof ReduceResponseSchema>;

function computeCandidateId(draft: CandidateDraft): string {
  const key = `${draft.classification}:${normalizeKey(draft.title)}:${normalizeKey(draft.intent)}`;
  return sha1(key);
}

function toCandidate(draft: CandidateDraft): Candidate {
  const candidate: Candidate = {
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    candidateId: computeCandidateId(draft),
    classification: draft.classification,
    title: draft.title.trim(),
    description: draft.description.trim(),
    intent: draft.intent.trim(),
    triggerHints: draft.triggerHints?.map((t) => t.trim()).filter(Boolean),
    inputs: draft.inputs?.map((t) => t.trim()).filter(Boolean),
    outputs: draft.outputs?.map((t) => t.trim()).filter(Boolean),
    limitations: draft.limitations?.map((t) => t.trim()).filter(Boolean),
    supportingSessions: draft.supportingSessions.map((s) => ({
      sessionId: s.sessionId,
      rolloutPath: s.rolloutPath,
      evidenceQuotes: s.evidenceQuotes?.map((q) => q.trim()).filter(Boolean)
    })),
    needsMoreContext: draft.needsMoreContext,
    contextRequests: draft.contextRequests?.map((r) => ({ requestId: r.requestId, sessionId: r.sessionId, request: r.request }))
  };
  validateOrThrow(CandidateSchema, candidate, "Candidate");
  return candidate;
}

function buildMiningPrompt(packetContents: string): string {
  return renderPromptFile("mining_map.md", {
    PACKET_CONTENTS: packetContents
  });
}

function buildRefinePrompt(candidate: CandidateDraft, context: string): string {
  return renderPromptFile("mining_refine.md", {
    CANDIDATE_JSON: JSON.stringify(candidate, null, 2),
    CONTEXT: context
  });
}

function buildReducePrompt(candidates: Array<Pick<Candidate, "candidateId" | "classification" | "title" | "description" | "intent" | "supportingSessions">>): string {
  return renderPromptFile("mining_reduce.md", {
    CANDIDATES_JSON: JSON.stringify({ candidates }, null, 2)
  });
}

function buildDeepDiveContext(
  digestsBySessionId: Map<string, SessionDigest>,
  requests: Array<{ requestId: string; sessionId: string; request: string }>
): string {
  const MAX_REQUESTS = 4;
  const blocks: string[] = [];
  for (const req of requests.slice(0, MAX_REQUESTS)) {
    const digest = digestsBySessionId.get(req.sessionId);
    if (!digest) continue;

    const requestIndex = parseRequestIndex(req.requestId, req.sessionId);
    if (!requestIndex) continue;

    const window = renderDigestWindow(digest, requestIndex);
    blocks.push([
      `## ${req.requestId} (${digest.date})`,
      `Rollout: ${shortenRolloutPath(digest.rolloutPath)}`,
      `Why needed: ${req.request}`,
      "",
      window,
      ""
    ].filter(Boolean).join("\n"));
  }
  return blocks.join("\n");
}

function shortenRolloutPath(p: string): string {
  const idx = p.lastIndexOf(path.sep + "sessions" + path.sep);
  if (idx === -1) return p.replace(/\/Users\/[^/\s]+/g, "~");
  return `~/.codex${p.slice(idx)}`;
}

function parseRequestIndex(requestId: string, sessionId: string): number | null {
  if (!requestId) return null;
  if (!requestId.startsWith(`${sessionId}:`)) return null;
  const idx = Number(requestId.slice(sessionId.length + 1));
  if (!Number.isFinite(idx) || idx <= 0) return null;
  return idx;
}

function truncate(text: string, maxChars: number): string {
  const next = String(text || "").trim();
  if (next.length <= maxChars) return next;
  return `${next.slice(0, maxChars)}\n[…truncated…]`;
}

function compactContextText(text: string): string {
  // Keep refinement context readable and bounded: remove env dumps, patch hunks, and huge code fences.
  let next = String(text || "");
  next = next.replace(/<environment_context>[\s\S]*?<\/environment_context>/gi, "").trim();
  next = next.replace(/\*{3} Begin Patch[\s\S]*?\*{3} End Patch/gi, "[patch omitted]");
  next = next.replace(/```[\s\S]*?```/g, (block) => {
    const lines = block.split("\n").length;
    if (block.length <= 1200 && lines <= 40) return block;
    return `\`\`\`\n[code omitted: ${lines} lines]\n\`\`\``;
  });
  return next.trim();
}

function renderDigestWindow(digest: SessionDigest, requestIndex: number): string {
  const userPromptIndices: number[] = [];
  for (let i = 0; i < digest.items.length; i += 1) {
    if (digest.items[i]?.kind === "user_prompt") userPromptIndices.push(i);
  }

  const anchorIdx = userPromptIndices[requestIndex - 1];
  if (anchorIdx == null) return "";
  const prevIdx = requestIndex > 1 ? userPromptIndices[requestIndex - 2] : null;
  const nextIdx = userPromptIndices[requestIndex] ?? digest.items.length;

  const prevUser = prevIdx == null ? "" : digest.items[prevIdx]?.kind === "user_prompt" ? digest.items[prevIdx].text : "";
  const prevOutcome = prevIdx == null
    ? ""
    : pickLastAssistantInRange(digest.items, prevIdx + 1, anchorIdx);

  const user = digest.items[anchorIdx]?.kind === "user_prompt" ? digest.items[anchorIdx].text : "";

  const toolCalls: Array<{ tool: string; command?: string; summary: string }> = [];
  const assistantMessages: string[] = [];

  for (let i = anchorIdx + 1; i < nextIdx; i += 1) {
    const item = digest.items[i];
    if (!item) continue;
    if (item.kind === "tool_call") {
      if (!shouldIncludeToolTrace(item.tool)) continue;
      toolCalls.push(sanitizeToolTrace({ tool: item.tool, command: item.command, summary: item.summary }, { workdir: digest.workingDirectory }));
      continue;
    }
    if (item.kind === "assistant_summary" || item.kind === "assistant_plan") {
      const cleaned = compactContextText(item.text);
      if (cleaned) assistantMessages.push(cleaned);
    }
  }

  const toolLines = summarizeToolCalls(toolCalls);
  const assistantBlock = summarizeAssistantMessages(assistantMessages);

  const parts: string[] = [];

  if (prevUser.trim()) {
    parts.push("### Previous user message");
    parts.push(truncate(compactContextText(prevUser), 1600));
    parts.push("");
  }
  if (prevOutcome.trim()) {
    parts.push("### Previous outcome (assistant)");
    parts.push(truncate(compactContextText(prevOutcome), 2000));
    parts.push("");
  }

  parts.push("### User message");
  parts.push(truncate(compactContextText(user), 2000));
  parts.push("");

  if (toolLines.length) {
    parts.push(`### Tools (${toolCalls.length} calls)`);
    parts.push(toolLines.join("\n"));
    parts.push("");
  }

  if (assistantBlock.trim()) {
    parts.push(`### Assistant outcome (${assistantMessages.length} messages)`);
    parts.push(assistantBlock);
    parts.push("");
  }

  return parts.join("\n").trim();
}

function pickLastAssistantInRange(items: SessionDigest["items"], startInclusive: number, endExclusive: number): string {
  for (let i = endExclusive - 1; i >= startInclusive; i -= 1) {
    const item = items[i];
    if (!item) continue;
    if (item.kind === "assistant_summary" || item.kind === "assistant_plan") return item.text;
  }
  return "";
}

function summarizeToolCalls(toolCalls: Array<{ tool: string; command?: string; summary: string }>): string[] {
  if (toolCalls.length === 0) return [];
  const head = 10;
  const tail = 4;
  const max = head + tail;
  const lines = toolCalls.map((t) => {
    const name = String(t.tool || "").split(".").pop() || String(t.tool || "tool");
    const detail = t.command ? t.command : t.summary;
    return `- ${name}${detail ? `: ${detail}` : ""}`;
  });
  if (lines.length <= max) return lines;
  const omitted = lines.length - max;
  return [...lines.slice(0, head), `- … (${omitted} more tool calls omitted) …`, ...lines.slice(-tail)];
}

function summarizeAssistantMessages(messages: string[]): string {
  if (messages.length === 0) return "";
  if (messages.length === 1) return truncate(messages[0] ?? "", 4000);
  const first = truncate(messages[0] ?? "", 1800);
  const last = truncate(messages[messages.length - 1] ?? "", 2400);
  return `${first}\n\n---\n\n${last}`;
}

export type MinePacketsStats = {
  packetsTotal: number;
  packetsMined: number;
  calls: number;
  usage: EngineUsage | null;
};

function uniqueInOrder(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    if (seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out;
}

export async function mineCandidatesFromPackets(params: {
  engine: Engine;
  packets: Array<{ packetId: string; contents: string }>;
  digestsBySessionId: Map<string, SessionDigest>;
  readPacketResult: (packetId: string) => { candidateIds: string[] } | null;
  writePacketResult: (packetId: string, candidateIds: string[], usage: EngineUsage | null) => void;
  readCandidate: (candidateId: string) => Candidate | null;
  writeCandidate: (candidate: Candidate) => void;
  readRefinement?: (candidateId: string, inputHash: string) => CandidateDraft | null;
  writeRefinement?: (candidateId: string, inputHash: string, draft: CandidateDraft, usage: EngineUsage | null) => void;
  refinementSalt?: string;
  onProgress?: (p: {
    processed: number;
    total: number;
    calls: number;
    usage: EngineUsage | null;
    suggestedTitles: string[];
    lastPacket?: { candidateCount: number; topTitles: string[] };
  }) => void;
}): Promise<{ candidates: Candidate[]; stats: MinePacketsStats }> {
  const allCandidates = new Map<string, Candidate>();
  let calls = 0;
  let usage: EngineUsage | null = null;
  let processed = 0;

  for (const packet of params.packets) {
    const cached = params.readPacketResult(packet.packetId);
    if (cached?.candidateIds?.length) {
      for (const id of cached.candidateIds) {
        const cand = params.readCandidate(id);
        if (cand) allCandidates.set(cand.candidateId, cand);
      }
      const packetCandidates = uniqueInOrder(cached.candidateIds)
        .map((id) => allCandidates.get(id))
        .filter(Boolean) as Candidate[];
      const nonSkip = packetCandidates.filter((c) => c.classification !== "skip");
      processed += 1;
      params.onProgress?.({
        processed,
        total: params.packets.length,
        calls,
        usage,
        suggestedTitles: Array.from(allCandidates.values()).slice(0, 3).map((c) => c.title),
        lastPacket: {
          candidateCount: nonSkip.length,
          topTitles: nonSkip.slice(0, 2).map((c) => c.title)
        }
      });
      continue;
    }

    const prompt = buildMiningPrompt(packet.contents);
    const run = await params.engine.run(prompt, { outputSchema: PacketMiningResponseSchema });
    calls += 1;
    usage = mergeUsage(usage, run.usage);

    const parsed = parseJsonSafe(run.text);
    validateOrThrow(PacketMiningResponseSchema, parsed, "PacketMiningResponse");
    const drafts = (parsed as PacketMiningResponse).candidates;

    const packetCandidateIds: string[] = [];
    for (const draft of drafts) {
      let currentDraft = draft;
      if (draft.needsMoreContext && draft.contextRequests?.length) {
        const context = buildDeepDiveContext(params.digestsBySessionId, draft.contextRequests);
        const inputHash = sha1(JSON.stringify({ salt: params.refinementSalt || "", draft, context }));
        const cachedRefined = params.readRefinement?.(computeCandidateId(draft), inputHash);
        if (cachedRefined) {
          currentDraft = cachedRefined;
        } else if (context.trim()) {
          const refinePrompt = buildRefinePrompt(draft, context);
          const refineRun = await params.engine.run(refinePrompt, { outputSchema: CandidateDraftSchema });
          calls += 1;
          usage = mergeUsage(usage, refineRun.usage);
          const refinedParsed = parseJsonSafe(refineRun.text);
          validateOrThrow(CandidateDraftSchema, refinedParsed, "CandidateDraft");
          currentDraft = refinedParsed as CandidateDraft;
          params.writeRefinement?.(computeCandidateId(draft), inputHash, currentDraft, refineRun.usage);
        }
      }

      const candidate = toCandidate(currentDraft);
      params.writeCandidate(candidate);
      allCandidates.set(candidate.candidateId, candidate);
      packetCandidateIds.push(candidate.candidateId);
    }

    params.writePacketResult(packet.packetId, packetCandidateIds, run.usage);
    const packetCandidates = uniqueInOrder(packetCandidateIds)
      .map((id) => allCandidates.get(id))
      .filter(Boolean) as Candidate[];
    const nonSkip = packetCandidates.filter((c) => c.classification !== "skip");
    processed += 1;
    const suggestedTitles = Array.from(allCandidates.values()).slice(0, 3).map((c) => c.title);
    params.onProgress?.({
      processed,
      total: params.packets.length,
      calls,
      usage,
      suggestedTitles,
      lastPacket: {
        candidateCount: nonSkip.length,
        topTitles: nonSkip.slice(0, 2).map((c) => c.title)
      }
    });
  }

  return {
    candidates: Array.from(allCandidates.values()),
    stats: {
      packetsTotal: params.packets.length,
      packetsMined: processed,
      calls,
      usage
    }
  };
}

export function buildEvidenceFromCandidates(candidateIds: string[], candidatesById: Map<string, Candidate>): Cluster["evidence"] {
  const evidence: Cluster["evidence"] = [];
  const seen = new Set<string>();
  for (const id of candidateIds) {
    const cand = candidatesById.get(id);
    if (!cand) continue;
    for (const session of cand.supportingSessions) {
      if (evidence.length >= 5) break;
      const quotes = session.evidenceQuotes?.filter(Boolean) || [];
      const excerpt = quotes[0] || `${cand.title} — ${cand.intent}`;
      const key = `${session.sessionId}:${excerpt}`;
      if (seen.has(key)) continue;
      seen.add(key);
      evidence.push({ sessionId: session.sessionId, rolloutPath: session.rolloutPath, excerpt, position: 0 });
    }
    if (evidence.length >= 5) break;
  }
  if (evidence.length === 0) {
    const fallback = candidatesById.get(candidateIds[0] || "");
    if (fallback?.supportingSessions?.[0]) {
      evidence.push({
        sessionId: fallback.supportingSessions[0].sessionId,
        rolloutPath: fallback.supportingSessions[0].rolloutPath,
        excerpt: `${fallback.title} — ${fallback.intent}`,
        position: 0
      });
    }
  }
  for (const ev of evidence) validateOrThrow(EvidenceSchema, ev, "Evidence");
  return evidence;
}

export function buildClusterFromCandidates(params: {
  canonical: Cluster["canonical"];
  recommendedOutput: Cluster["recommendedOutput"];
  memberCandidateIds: string[];
  candidatesById: Map<string, Candidate>;
  clusterId?: string;
}): Cluster {
  const memberIds = Array.from(new Set(params.memberCandidateIds)).filter((id) => params.candidatesById.has(id));
  if (memberIds.length === 0) {
    throw new Error("Cannot build cluster without member candidates");
  }
  const sessionIds = new Set<string>();
  for (const id of memberIds) {
    const cand = params.candidatesById.get(id);
    if (!cand) continue;
    for (const s of cand.supportingSessions) sessionIds.add(s.sessionId);
  }
  const clusterId = params.clusterId || sha1(`${normalizeKey(params.canonical.title)}:${memberIds.sort().join("|")}`);
  const evidence = buildEvidenceFromCandidates(memberIds, params.candidatesById);
  const cluster: Cluster = {
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    clusterId,
    recommendedOutput: params.recommendedOutput,
    canonical: params.canonical,
    memberCandidateIds: memberIds,
    evidence,
    stats: { sessionCount: sessionIds.size, memberCount: memberIds.length },
    scores: { confidence: 0.7, value: sessionIds.size }
  };
  validateOrThrow(ClusterSchema, cluster, "Cluster");
  return cluster;
}

export async function consolidateCandidatesToClusters(params: {
  engine: Engine;
  candidates: Candidate[];
  onProgress?: (p: { calls: number; usage: EngineUsage | null }) => void;
}): Promise<{ clusters: Cluster[]; usage: EngineUsage | null; calls: number }> {
  const candidatesToSend = params.candidates
    .filter((c) => c.classification !== "skip")
    .map((c) => ({
      candidateId: c.candidateId,
      classification: c.classification,
      title: c.title,
      description: c.description,
      intent: c.intent,
      supportingSessions: c.supportingSessions
    }));

  const prompt = buildReducePrompt(candidatesToSend);
  const run = await params.engine.run(prompt, { outputSchema: ReduceResponseSchema });
  const parsed = parseJsonSafe(run.text);
  validateOrThrow(ReduceResponseSchema, parsed, "ReduceResponse");
  const response = parsed as ReduceResponse;

  const candidatesById = new Map(params.candidates.map((c) => [c.candidateId, c]));

  const clusters: Cluster[] = [];
  for (const draft of response.clusters) {
    const memberIds = Array.from(new Set(draft.memberCandidateIds)).filter((id) => candidatesById.has(id));
    if (memberIds.length === 0) continue;
    const cluster = buildClusterFromCandidates({
      canonical: draft.canonical,
      recommendedOutput: draft.recommendedOutput,
      memberCandidateIds: memberIds,
      candidatesById
    });
    clusters.push(cluster);
  }

  params.onProgress?.({ calls: 1, usage: run.usage });
  return { clusters, usage: run.usage, calls: 1 };
}

export function summarizeMiningCorpus(synopses: SessionSynopsis[]): {
  sessions: number;
  withOutcome: number;
  totalRequests: number;
  requestsWithToolTrace: number;
  redactions: Record<string, number>;
  estimatedTokens: number;
} {
  let withOutcome = 0;
  let totalRequests = 0;
  let requestsWithToolTrace = 0;
  const redactions: Record<string, number> = {};
  let chars = 0;
  for (const s of synopses) {
    if (s.finalOutcome) withOutcome += 1;

    const requests = s.requests || [];
    totalRequests += requests.length;
    for (const r of requests) {
      chars += (r.user || "").length;
      const toolCalls = r.toolCalls;
      if (toolCalls?.length) {
        requestsWithToolTrace += 1;
        for (const t of toolCalls.slice(0, 10)) {
          chars += String(t.tool || "").length + String(t.command || "").length + String(t.summary || "").length + 12;
        }
      }
      chars += 120; // metadata/headers overhead
    }

    for (const r of s.redactions || []) {
      redactions[r] = (redactions[r] || 0) + 1;
    }
  }
  return {
    sessions: synopses.length,
    withOutcome,
    totalRequests,
    requestsWithToolTrace,
    redactions,
    estimatedTokens: Math.ceil(chars / 4)
  };
}

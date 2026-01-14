import { Type, Static } from "@sinclair/typebox";
import { sha1 } from "../shared/hash.js";
import { validateOrThrow } from "../shared/validate.js";
import type { Candidate, Cluster, SessionDigest, SessionSynopsis } from "../shared/schema.js";
import { CandidateSchema, ClusterSchema, EvidenceSchema } from "../shared/schema.js";
import type { Engine, EngineUsage } from "./types.js";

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
    contextRequests: draft.contextRequests?.map((r) => ({ sessionId: r.sessionId, request: r.request }))
  };
  validateOrThrow(CandidateSchema, candidate, "Candidate");
  return candidate;
}

function buildMiningPrompt(packetContents: string): string {
  return [
    "You are mining reusable Codex skills and custom prompts from compressed Codex session synopses.",
    "",
    "Instructions:",
    "- Propose reusable patterns only (skills/prompts). Skip one-offs.",
    "- Prefer skills when the behavior should be auto-selected; prefer prompts when it should be invoked explicitly.",
    "- Cite supporting sessions by id and rollout path.",
    "- Include 1–3 short evidence quotes per candidate when possible.",
    "- Return concise, discriminative titles and descriptions.",
    "- Output must include ALL fields defined by the schema. Use empty arrays when none; use needsMoreContext=false when not requesting more context.",
    "- DO NOT use tools. DO NOT include any additional text. Output JSON only.",
    "",
    "Corpus packet:",
    packetContents
  ].join("\n");
}

function buildRefinePrompt(candidate: CandidateDraft, context: string): string {
  return [
    "You are refining a mined candidate for a reusable Codex skill or prompt.",
    "",
    "Given the candidate draft and extra context excerpts, improve title/description/intent/triggers and adjust classification if needed.",
    "- Keep it focused and reusable.",
    "- Keep title and description short and discriminative.",
    "- Preserve supportingSessions and add/adjust evidenceQuotes if the context provides better ones.",
    "- If this is not reusable, set classification to \"skip\".",
    "- Output must include ALL fields defined by the schema. Use empty arrays when none; use needsMoreContext=false when done.",
    "- DO NOT use tools. Output JSON only.",
    "",
    "Candidate draft JSON:",
    JSON.stringify(candidate, null, 2),
    "",
    "Extra context:",
    context
  ].join("\n");
}

function buildReducePrompt(candidates: Array<Pick<Candidate, "candidateId" | "classification" | "title" | "description" | "intent" | "supportingSessions">>): string {
  return [
    "You are consolidating mined candidates into deduped clusters for Codex skills/prompts.",
    "",
    "Task:",
    "- Merge duplicates across candidates.",
    "- Split overly broad candidates if they contain multiple distinct intents.",
    "- Output clusters with canonical summaries and memberCandidateIds.",
    "- recommendedOutput should match the canonical classification (skill|prompt|skip).",
    "- Output must include ALL fields defined by the schema. Use empty arrays when none.",
    "- DO NOT use tools. Output JSON only.",
    "",
    "Candidates JSON:",
    JSON.stringify({ candidates }, null, 2)
  ].join("\n");
}

function buildDeepDiveContext(
  digestsBySessionId: Map<string, SessionDigest>,
  requests: Array<{ sessionId: string; request: string }>
): string {
  const blocks: string[] = [];
  for (const req of requests.slice(0, 6)) {
    const digest = digestsBySessionId.get(req.sessionId);
    if (!digest) continue;
    const tail = digest.items.slice(-20);
    const window = tail
      .map((item) => {
        if (item.kind === "tool_call") return `tool_call: ${item.tool} ${item.command ? `(${item.command})` : ""} ${item.summary}`;
        return `${item.kind}: ${item.text}`;
      })
      .join("\n");
    blocks.push([
      `## Session ${digest.sessionId} (${digest.date})`,
      `Request: ${req.request}`,
      `Rollout: ${digest.rolloutPath}`,
      digest.workingDirectory ? `Workdir: ${digest.workingDirectory}` : "",
      "",
      window,
      ""
    ].filter(Boolean).join("\n"));
  }
  return blocks.join("\n");
}

export type MinePacketsStats = {
  packetsTotal: number;
  packetsMined: number;
  calls: number;
  usage: EngineUsage | null;
};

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
  onProgress?: (p: { processed: number; total: number; calls: number; usage: EngineUsage | null; suggestedTitles: string[] }) => void;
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
      processed += 1;
      params.onProgress?.({
        processed,
        total: params.packets.length,
        calls,
        usage,
        suggestedTitles: Array.from(allCandidates.values()).slice(0, 3).map((c) => c.title)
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
        const inputHash = sha1(JSON.stringify({ draft, context }));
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
    processed += 1;
    const suggestedTitles = Array.from(allCandidates.values())
      .filter((c) => c.classification !== "skip")
      .slice(0, 3)
      .map((c) => c.title);
    params.onProgress?.({ processed, total: params.packets.length, calls, usage, suggestedTitles });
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

function buildEvidenceFromCandidates(candidateIds: string[], candidatesById: Map<string, Candidate>): Cluster["evidence"] {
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
    const sessionIds = new Set<string>();
    for (const id of memberIds) {
      const cand = candidatesById.get(id);
      if (!cand) continue;
      for (const s of cand.supportingSessions) sessionIds.add(s.sessionId);
    }
    const clusterId = sha1(`${normalizeKey(draft.canonical.title)}:${memberIds.sort().join("|")}`);
    const evidence = buildEvidenceFromCandidates(memberIds, candidatesById);
    const cluster: Cluster = {
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      clusterId,
      recommendedOutput: draft.recommendedOutput,
      canonical: draft.canonical,
      memberCandidateIds: memberIds,
      evidence,
      stats: { sessionCount: sessionIds.size, memberCount: memberIds.length },
      scores: { confidence: 0.7, value: sessionIds.size }
    };
    validateOrThrow(ClusterSchema, cluster, "Cluster");
    clusters.push(cluster);
  }

  params.onProgress?.({ calls: 1, usage: run.usage });
  return { clusters, usage: run.usage, calls: 1 };
}

export function summarizeMiningCorpus(synopses: SessionSynopsis[]): {
  sessions: number;
  withOutcome: number;
  totalUserInputs: number;
  redactions: Record<string, number>;
  estimatedTokens: number;
} {
  let withOutcome = 0;
  let totalUserInputs = 0;
  const redactions: Record<string, number> = {};
  let chars = 0;
  for (const s of synopses) {
    if (s.finalOutcome) withOutcome += 1;
    totalUserInputs += s.userInputs.length;
    for (const r of s.redactions || []) {
      redactions[r] = (redactions[r] || 0) + 1;
    }
    chars += s.userInputs.join("\n").length + (s.finalOutcome?.length || 0);
  }
  return {
    sessions: synopses.length,
    withOutcome,
    totalUserInputs,
    redactions,
    estimatedTokens: Math.ceil(chars / 4)
  };
}

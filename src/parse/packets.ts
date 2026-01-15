import path from "node:path";
import { sha1 } from "../shared/hash.js";
import type { CorpusPacket, SessionSynopsis } from "../shared/schema.js";

export type PacketFormat = "md" | "json";

export type PacketizeOptions = {
  maxTokens: number;
  format: PacketFormat;
  packetsDir: string;
};

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function shortenRolloutPath(p: string): string {
  const idx = p.lastIndexOf(path.sep + "sessions" + path.sep);
  if (idx === -1) return p;
  return `~/.codex${p.slice(idx)}`;
}

type MiningRequest = {
  requestId: string;
  sessionId: string;
  date: string;
  rolloutPath: string;
  user: string;
  toolCalls?: Array<{ tool: string; command?: string; summary: string }>;
  redactions?: string[];
};

function normalizeToolName(tool: string): string {
  const parts = tool.split(".");
  return (parts[parts.length - 1] || tool).trim();
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function truncate(text: string, max = 140): string {
  const next = oneLine(text);
  if (next.length <= max) return next;
  return `${next.slice(0, Math.max(0, max - 1))}…`;
}

function formatRequestMd(r: MiningRequest): string {
  const meta: string[] = [];
  meta.push(`- Request: ${r.requestId}`);
  meta.push(`- Session: ${r.sessionId}`);
  meta.push(`- Date: ${r.date}`);
  meta.push(`- Rollout: ${shortenRolloutPath(r.rolloutPath)}`);

  if (r.toolCalls?.length) {
    const toolLines = r.toolCalls
      .slice(0, 10)
      .map((t) => {
        const name = normalizeToolName(t.tool);
        const cmd = t.command ? truncate(String(t.command), 120) : truncate(String(t.summary || ""), 120);
        return `  - ${name}${cmd ? `: ${cmd}` : ""}`;
      });
    meta.push(`- Tools:\n${toolLines.join("\n")}`);
  }

  if (r.redactions?.length) meta.push(`- Redactions: ${r.redactions.join(", ")}`);

  return [
    `## Request ${r.requestId}`,
    meta.join("\n"),
    "",
    "### User request",
    r.user.trim() ? r.user.trim() : "(empty)",
    ""
  ].join("\n");
}

function synopsisToMiningRequests(s: SessionSynopsis): MiningRequest[] {
  if (!s.requests?.length) return [];
  return s.requests
    .filter((r) => Boolean(r.user && r.user.trim()))
    .map((r) => ({
      requestId: r.requestId,
      sessionId: s.sessionId,
      date: s.date,
      rolloutPath: s.rolloutPath,
      user: r.user,
      toolCalls: r.toolCalls?.length ? r.toolCalls : undefined,
      redactions: r.redactions?.length ? r.redactions : undefined
    }));
}

function formatPacketJson(requests: MiningRequest[]): unknown {
  return {
    schemaVersion: 1,
    requests: requests.map((r) => ({
      requestId: r.requestId,
      sessionId: r.sessionId,
      date: r.date,
      rolloutPath: shortenRolloutPath(r.rolloutPath),
      user: r.user,
      toolCalls: r.toolCalls?.length
        ? r.toolCalls.map((t) => ({
            tool: normalizeToolName(t.tool),
            command: t.command,
            summary: t.summary
          }))
        : []
    }))
  };
}

function formatPacketContents(requests: MiningRequest[], format: PacketFormat): string {
  if (format === "json") {
    return JSON.stringify(formatPacketJson(requests), null, 2);
  }
  const header = [
    "# CodexSkillExtractor Corpus Packet",
    "",
    "This file contains many extracted user requests from Codex sessions.",
    "Each request includes the user message plus a minimal tool trace (no tool outputs).",
    "",
    "---",
    ""
  ].join("\n");
  return header + requests.map(formatRequestMd).join("\n");
}

export function packetizeSynopses(synopses: SessionSynopsis[], options: PacketizeOptions): CorpusPacket[] {
  const maxTokens = Math.max(1000, options.maxTokens);
  const ordered = synopses
    .flatMap((s) => synopsisToMiningRequests(s))
    .sort((a, b) => (a.date === b.date ? a.requestId.localeCompare(b.requestId) : a.date.localeCompare(b.date)));

  const packets: CorpusPacket[] = [];
  let current: MiningRequest[] = [];
  let currentTokens = 0;

  const flush = () => {
    if (!current.length) return;
    const contents = formatPacketContents(current, options.format);
    const estimatedTokens = estimateTokens(contents);
    const packetId = sha1(contents);
    const ext = options.format === "json" ? "json" : "md";
    const packetPath = path.join(options.packetsDir, `${packetId}.${ext}`);
    const sessionIds = Array.from(new Set(current.map((r) => r.sessionId)));
    packets.push({
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      packetId,
      sessionIds,
      estimatedTokens,
      format: options.format,
      path: packetPath
    });
    current = [];
    currentTokens = 0;
  };

  for (const request of ordered) {
    const single = formatPacketContents([request], options.format);
    const est = estimateTokens(single);
    if (current.length > 0 && currentTokens + est > maxTokens) {
      flush();
    }
    current.push(request);
    currentTokens += est;
  }
  flush();

  return packets;
}

export function packetizeSynopsesWithContents(
  synopses: SessionSynopsis[],
  options: PacketizeOptions
): Array<{ packet: CorpusPacket; contents: string }> {
  const maxTokens = Math.max(1000, options.maxTokens);
  const ordered = synopses
    .flatMap((s) => synopsisToMiningRequests(s))
    .sort((a, b) => (a.date === b.date ? a.requestId.localeCompare(b.requestId) : a.date.localeCompare(b.date)));

  const packets: CorpusPacket[] = [];
  const packetContents = new Map<string, string>();
  let current: MiningRequest[] = [];
  let currentTokens = 0;

  const flush = () => {
    if (!current.length) return;
    const contents = formatPacketContents(current, options.format);
    const estimatedTokens = estimateTokens(contents);
    const packetId = sha1(contents);
    const ext = options.format === "json" ? "json" : "md";
    const packetPath = path.join(options.packetsDir, `${packetId}.${ext}`);
    const sessionIds = Array.from(new Set(current.map((r) => r.sessionId)));
    packetContents.set(packetId, contents);
    packets.push({
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      packetId,
      sessionIds,
      estimatedTokens,
      format: options.format,
      path: packetPath
    });
    current = [];
    currentTokens = 0;
  };

  for (const request of ordered) {
    const single = formatPacketContents([request], options.format);
    const est = estimateTokens(single);
    if (current.length > 0 && currentTokens + est > maxTokens) {
      flush();
    }
    current.push(request);
    currentTokens += est;
  }
  flush();

  return packets.map((packet) => ({ packet, contents: packetContents.get(packet.packetId) || "" }));
}

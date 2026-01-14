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

function formatSynopsisMd(s: SessionSynopsis): string {
  const meta: string[] = [];
  meta.push(`- Session: ${s.sessionId}`);
  meta.push(`- Date: ${s.date}`);
  meta.push(`- Rollout: ${shortenRolloutPath(s.rolloutPath)}`);
  if (s.workingDirectory) meta.push(`- Workdir: ${s.workingDirectory}`);
  if (s.counts) {
    const turns = s.counts.turns != null ? `turns ${s.counts.turns}` : "";
    const tools = s.counts.toolCalls != null ? `toolCalls ${s.counts.toolCalls}` : "";
    const images = s.counts.images != null ? `images ${s.counts.images}` : "";
    const parts = [turns, tools, images].filter(Boolean).join(" · ");
    if (parts) meta.push(`- Counts: ${parts}`);
  }
  if (s.tokens) {
    const input = s.tokens.input != null ? `in ${s.tokens.input}` : "";
    const cached = s.tokens.cachedInput != null ? `cached ${s.tokens.cachedInput}` : "";
    const output = s.tokens.output != null ? `out ${s.tokens.output}` : "";
    const reasoning = s.tokens.reasoning != null ? `reasoning ${s.tokens.reasoning}` : "";
    const total = s.tokens.total != null ? `total ${s.tokens.total}` : "";
    const parts = [input, cached, output, reasoning, total].filter(Boolean).join(" · ");
    if (parts) meta.push(`- Tokens: ${parts}`);
  }
  if (s.redactions?.length) meta.push(`- Redactions: ${s.redactions.join(", ")}`);

  const user = s.userInputs.length
    ? s.userInputs.map((t, i) => `(${i + 1}) ${t}`).join("\n")
    : "(none)";
  const outcome = s.finalOutcome?.trim() ? s.finalOutcome.trim() : "(missing)";

  return [
    `## Session ${s.sessionId} (${s.date})`,
    meta.join("\n"),
    "",
    "### User inputs",
    user,
    "",
    "### Final outcome",
    outcome,
    ""
  ].join("\n");
}

function formatSynopsisJson(s: SessionSynopsis): unknown {
  return s;
}

function formatPacketContents(synopses: SessionSynopsis[], format: PacketFormat): string {
  if (format === "json") {
    return JSON.stringify({ schemaVersion: 1, sessions: synopses.map(formatSynopsisJson) }, null, 2);
  }
  const header = [
    "# CodexSkillExtractor Corpus Packet",
    "",
    "This file contains many compressed Codex session synopses.",
    "Each session includes user inputs and a final outcome (if present).",
    "",
    "---",
    ""
  ].join("\n");
  return header + synopses.map(formatSynopsisMd).join("\n");
}

export function packetizeSynopses(synopses: SessionSynopsis[], options: PacketizeOptions): CorpusPacket[] {
  const maxTokens = Math.max(1000, options.maxTokens);
  const ordered = [...synopses].sort((a, b) => (a.date === b.date ? a.sessionId.localeCompare(b.sessionId) : a.date.localeCompare(b.date)));

  const packets: CorpusPacket[] = [];
  let current: SessionSynopsis[] = [];
  let currentTokens = 0;

  const flush = () => {
    if (!current.length) return;
    const contents = formatPacketContents(current, options.format);
    const estimatedTokens = estimateTokens(contents);
    const packetId = sha1(contents);
    const ext = options.format === "json" ? "json" : "md";
    const packetPath = path.join(options.packetsDir, `${packetId}.${ext}`);
    packets.push({
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      packetId,
      sessionIds: current.map((s) => s.sessionId),
      estimatedTokens,
      format: options.format,
      path: packetPath
    });
    current = [];
    currentTokens = 0;
  };

  for (const synopsis of ordered) {
    const single = formatPacketContents([synopsis], options.format);
    const est = estimateTokens(single);
    if (current.length > 0 && currentTokens + est > maxTokens) {
      flush();
    }
    current.push(synopsis);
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
  const ordered = [...synopses].sort((a, b) => (a.date === b.date ? a.sessionId.localeCompare(b.sessionId) : a.date.localeCompare(b.date)));

  const packets: CorpusPacket[] = [];
  const packetContents = new Map<string, string>();
  let current: SessionSynopsis[] = [];
  let currentTokens = 0;

  const flush = () => {
    if (!current.length) return;
    const contents = formatPacketContents(current, options.format);
    const estimatedTokens = estimateTokens(contents);
    const packetId = sha1(contents);
    const ext = options.format === "json" ? "json" : "md";
    const packetPath = path.join(options.packetsDir, `${packetId}.${ext}`);
    packetContents.set(packetId, contents);
    packets.push({
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      packetId,
      sessionIds: current.map((s) => s.sessionId),
      estimatedTokens,
      format: options.format,
      path: packetPath
    });
    current = [];
    currentTokens = 0;
  };

  for (const synopsis of ordered) {
    const single = formatPacketContents([synopsis], options.format);
    const est = estimateTokens(single);
    if (current.length > 0 && currentTokens + est > maxTokens) {
      flush();
    }
    current.push(synopsis);
    currentTokens += est;
  }
  flush();

  return packets.map((packet) => ({ packet, contents: packetContents.get(packet.packetId) || "" }));
}

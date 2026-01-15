export type ToolTraceEntry = {
  tool: string;
  command?: string;
  summary: string;
};

export type ToolTraceOptions = {
  workdir?: string;
  maxCommandChars?: number;
  maxSummaryChars?: number;
};

const DEFAULT_MAX_COMMAND_CHARS = 220;
const DEFAULT_MAX_SUMMARY_CHARS = 280;

const EXCLUDED_TOOL_PATTERNS: RegExp[] = [
  /^apply_patch$/i,
  /^functions\.apply_patch$/i,
  /^view_image$/i,
  /^functions\.view_image$/i
];

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function truncate(text: string, max: number): string {
  const next = oneLine(text);
  if (next.length <= max) return next;
  return `${next.slice(0, Math.max(0, max - 1))}…`;
}

function stripStdoutStderr(summary: string): string {
  const parts = summary
    .split("|")
    .map((p) => p.trim())
    .filter(Boolean)
    .filter((p) => !p.startsWith("out=") && !p.startsWith("err="));
  return parts.join(" | ");
}

function extractPrimaryCommand(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return raw;
  try {
    const parsed: any = JSON.parse(trimmed);
    const candidates = [
      parsed?.cmd,
      parsed?.command,
      parsed?.expression,
      parsed?.q,
      parsed?.location,
      parsed?.chars
    ];
    const first = candidates.find((v) => typeof v === "string" && v.trim());
    return first ? String(first) : raw;
  } catch {
    return raw;
  }
}

function redactHomePaths(text: string): string {
  // Keep common Codex-relative paths readable while avoiding leaking the username.
  return text.replace(/\/Users\/[^/\s]+/g, "~");
}

function redactWorkdir(text: string, workdir?: string): string {
  if (!workdir) return text;
  const normalized = workdir.replace(/[\\\/]+$/, "");
  if (!normalized) return text;
  return text.split(normalized).join("<WORKDIR>");
}

export function shouldIncludeToolTrace(tool: string): boolean {
  const name = String(tool || "");
  return !EXCLUDED_TOOL_PATTERNS.some((re) => re.test(name));
}

export function sanitizeToolTrace(entry: ToolTraceEntry, options: ToolTraceOptions = {}): ToolTraceEntry {
  const maxCommandChars = Math.max(40, options.maxCommandChars ?? DEFAULT_MAX_COMMAND_CHARS);
  const maxSummaryChars = Math.max(60, options.maxSummaryChars ?? DEFAULT_MAX_SUMMARY_CHARS);

  const tool = String(entry.tool || "").trim() || "tool";

  const rawCommand = entry.command != null ? extractPrimaryCommand(String(entry.command)) : "";
  const rawSummary = entry.summary != null ? String(entry.summary) : "";

  let command = rawCommand ? truncate(redactHomePaths(redactWorkdir(rawCommand, options.workdir)), maxCommandChars) : undefined;
  let summary = rawSummary ? stripStdoutStderr(rawSummary) : "tool call";
  summary = truncate(redactHomePaths(redactWorkdir(summary, options.workdir)), maxSummaryChars) || "tool call";

  // Prefer the command field when we have it; keep summary as a short descriptor.
  if (!command && summary.startsWith("cmd=")) {
    const cmd = summary.slice("cmd=".length);
    command = truncate(cmd, maxCommandChars);
  }

  return { tool, command, summary };
}

export function filterAndSanitizeToolTraces(entries: ToolTraceEntry[], options: ToolTraceOptions = {}): ToolTraceEntry[] {
  const out: ToolTraceEntry[] = [];
  for (const entry of entries) {
    if (!shouldIncludeToolTrace(entry.tool)) continue;
    out.push(sanitizeToolTrace(entry, options));
  }
  return out;
}

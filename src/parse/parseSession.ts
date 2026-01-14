import fs from "node:fs";
import readline from "node:readline";
import { redactText } from "./redact.js";
import type { SessionDigest } from "../shared/schema.js";

const MAX_TEXT = 4000;
const MAX_TOOL_OUTPUT = 800;

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}…`;
}

function pickTimestamp(obj: any): string | undefined {
  return obj.ts || obj.timestamp || obj.time || obj.created_at || obj.createdAt;
}

function extractText(obj: any): string | null {
  if (typeof obj.text === "string") return obj.text;
  if (typeof obj.content === "string") return obj.content;
  if (Array.isArray(obj.content)) {
    const textParts = obj.content
      .map((part: any) => (typeof part?.text === "string" ? part.text : null))
      .filter(Boolean);
    if (textParts.length) return textParts.join("\n");
  }
  return null;
}

function isSummary(obj: any): boolean {
  const t = String(obj.type || obj.event || "").toLowerCase();
  return t.includes("summary");
}

function isPlan(obj: any): boolean {
  const t = String(obj.type || obj.event || "").toLowerCase();
  return t.includes("plan");
}

function extractToolCall(obj: any): { tool: string; command?: string; summary: string } | null {
  const type = String(obj.type || obj.event || "").toLowerCase();
  const hasTool = obj.tool || obj.tool_name || obj.name || obj.toolCall?.name;
  const hasCommand = obj.command || obj.cmd || obj.args?.command || obj.input?.command;
  if (!hasTool && !hasCommand && !type.includes("tool")) return null;

  const tool = String(obj.tool || obj.tool_name || obj.name || obj.toolCall?.name || obj.toolType || "tool");
  const command = obj.command || obj.cmd || obj.args?.command || obj.input?.command;
  const exitCode = obj.exit_code ?? obj.exitCode ?? obj.result?.exit_code ?? obj.result?.exitCode;
  const stdout = obj.stdout || obj.output || obj.result?.stdout || obj.result?.output;
  const stderr = obj.stderr || obj.result?.stderr;
  const summaryParts = [] as string[];
  if (command) summaryParts.push(`cmd=${command}`);
  if (typeof exitCode === "number") summaryParts.push(`exit=${exitCode}`);
  if (stdout) summaryParts.push(`out=${truncate(String(stdout), MAX_TOOL_OUTPUT)}`);
  if (stderr) summaryParts.push(`err=${truncate(String(stderr), MAX_TOOL_OUTPUT)}`);
  const summary = summaryParts.join(" | ") || "tool call";
  return { tool, command, summary };
}

function accumulateTotals(totals: NonNullable<SessionDigest["totals"]>, obj: any): void {
  const usage = obj.usage || obj.token_usage || obj.tokens || obj.metrics;
  const input = usage?.input_tokens ?? usage?.prompt_tokens ?? obj.input_tokens;
  const output = usage?.output_tokens ?? usage?.completion_tokens ?? obj.output_tokens;
  const reasoning = usage?.reasoning_tokens ?? obj.reasoning_tokens;
  const toolTokens = usage?.tool_tokens ?? obj.tool_tokens;

  if (input != null) totals.inputTokens = (totals.inputTokens || 0) + Number(input || 0);
  if (output != null) totals.outputTokens = (totals.outputTokens || 0) + Number(output || 0);
  if (reasoning != null) totals.reasoningTokens = (totals.reasoningTokens || 0) + Number(reasoning || 0);
  if (toolTokens != null) totals.toolTokens = (totals.toolTokens || 0) + Number(toolTokens || 0);
}

export async function parseRolloutFile(params: {
  filePath: string;
  sessionId: string;
  date: string;
  rolloutPath: string;
  redactUrls?: boolean;
  redactSecrets?: boolean;
}): Promise<SessionDigest> {
  const items: SessionDigest["items"] = [];
  const totals: NonNullable<SessionDigest["totals"]> = {};
  let workingDirectory: string | undefined;

  const rl = readline.createInterface({
    input: fs.createReadStream(params.filePath, { encoding: "utf8" }),
    crlfDelay: Infinity
  });

  for await (const line of rl) {
    if (!line.trim()) continue;
    let obj: any;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }

    if (!workingDirectory) {
      workingDirectory = obj?.environment?.cwd || obj?.cwd || obj?.workingDirectory;
    }

    accumulateTotals(totals, obj);

    const ts = pickTimestamp(obj);
    const text = extractText(obj);
    const role = obj.role || obj.sender || obj.actor;

    if (role === "user" && text) {
      items.push({
        kind: "user_prompt",
        text: redactText(truncate(text, MAX_TEXT), {
          redactUrls: params.redactUrls,
          redactSecrets: params.redactSecrets
        }),
        ts
      });
      continue;
    }

    if (text && isSummary(obj)) {
      items.push({
        kind: "assistant_summary",
        text: redactText(truncate(text, MAX_TEXT), {
          redactUrls: params.redactUrls,
          redactSecrets: params.redactSecrets
        }),
        ts
      });
      continue;
    }

    if (text && isPlan(obj)) {
      items.push({
        kind: "assistant_plan",
        text: redactText(truncate(text, MAX_TEXT), {
          redactUrls: params.redactUrls,
          redactSecrets: params.redactSecrets
        }),
        ts
      });
      continue;
    }

    if (text && role === "assistant") {
      items.push({
        kind: "assistant_summary",
        text: redactText(truncate(text, MAX_TEXT), {
          redactUrls: params.redactUrls,
          redactSecrets: params.redactSecrets
        }),
        ts
      });
      continue;
    }

    const toolCall = extractToolCall(obj);
    if (toolCall) {
      items.push({
        kind: "tool_call",
        tool: toolCall.tool,
        command: toolCall.command ? truncate(String(toolCall.command), 400) : undefined,
        summary: redactText(toolCall.summary, {
          redactUrls: params.redactUrls,
          redactSecrets: params.redactSecrets
        }),
        ts
      });
    }
  }

  return {
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    sessionId: params.sessionId,
    date: params.date,
    rolloutPath: params.rolloutPath,
    workingDirectory,
    items,
    totals
  };
}

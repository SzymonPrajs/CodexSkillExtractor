import fs from "node:fs";
import readline from "node:readline";
import { redactText } from "./redact.js";
import type { SessionDigest } from "../shared/schema.js";

const MAX_TEXT = 4000;
const MAX_TOOL_OUTPUT = 800;

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}...`;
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

function extractTextFromContent(content: any): {
  text: string | null;
  inputTextParts: number;
  outputTextParts: number;
  imageParts: number;
} {
  if (!Array.isArray(content)) return { text: null, inputTextParts: 0, outputTextParts: 0, imageParts: 0 };
  const textParts: string[] = [];
  let inputTextParts = 0;
  let outputTextParts = 0;
  let imageParts = 0;
  for (const part of content) {
    const type = String(part?.type || "").toLowerCase();
    if (typeof part?.text === "string") {
      textParts.push(part.text);
      if (type.includes("input")) inputTextParts += 1;
      else if (type.includes("output")) outputTextParts += 1;
    }
    const hasImage = type.includes("image") || part?.image_url || part?.image;
    if (hasImage) imageParts += 1;
  }
  return {
    text: textParts.length ? textParts.join("\n") : null,
    inputTextParts,
    outputTextParts,
    imageParts
  };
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

function extractToolCallFromPayload(payload: any): { tool: string; command?: string; summary: string } | null {
  const type = String(payload?.type || "").toLowerCase();
  if (!type.includes("tool") && !type.includes("function_call") && !type.includes("custom_tool_call")) return null;
  const tool = String(payload?.name || payload?.tool || "tool");
  const command = payload?.arguments || payload?.input;

  if (tool.toLowerCase().includes("apply_patch") && typeof command === "string") {
    const touched = Array.from(new Set(
      command
        .split("\n")
        .map((line: string) => {
          const m = line.match(/^\*{3}\s+(?:Add|Update|Delete)\s+File:\s+(.+)\s*$/);
          return m?.[1]?.trim();
        })
        .filter(Boolean) as string[]
    ));
    const short = touched.length ? touched.slice(0, 6).join(", ") + (touched.length > 6 ? ", …" : "") : "unknown files";
    return { tool, command: touched.length ? short : undefined, summary: `apply_patch | files=${short}` };
  }

  const summaryParts: string[] = [];
  if (command) summaryParts.push(`cmd=${command}`);
  if (payload?.status) summaryParts.push(`status=${payload.status}`);
  const summary = summaryParts.join(" | ") || "tool call";
  return { tool, command, summary };
}

function mergeTokenTotals(
  totals: NonNullable<SessionDigest["totals"]>,
  usage: any,
  mode: "add" | "max"
): void {
  if (!usage) return;
  const input = usage?.input_tokens ?? usage?.prompt_tokens ?? usage?.inputTokens;
  const cachedInput = usage?.cached_input_tokens ?? usage?.cachedInputTokens;
  const output = usage?.output_tokens ?? usage?.completion_tokens ?? usage?.outputTokens;
  const reasoning = usage?.reasoning_output_tokens ?? usage?.reasoning_tokens ?? usage?.reasoningTokens;
  const toolTokens = usage?.tool_tokens ?? usage?.toolTokens;
  const total = usage?.total_tokens ?? usage?.totalTokens;

  const update = (key: keyof NonNullable<SessionDigest["totals"]>, value: any) => {
    if (value == null) return;
    const numeric = Number(value || 0);
    if (mode === "max") {
      totals[key] = Math.max(totals[key] || 0, numeric);
    } else {
      totals[key] = (totals[key] || 0) + numeric;
    }
  };

  update("inputTokens", input);
  update("cachedInputTokens", cachedInput);
  update("outputTokens", output);
  update("reasoningTokens", reasoning);
  update("toolTokens", toolTokens);
  update("totalTokens", total);
}

function accumulateTotals(totals: NonNullable<SessionDigest["totals"]>, obj: any): void {
  const usage = obj.usage || obj.token_usage || obj.tokens || obj.metrics || obj.payload?.usage || obj.payload?.token_usage;
  if (usage) mergeTokenTotals(totals, usage, "add");

  const payload = obj.payload;
  if (payload?.type === "token_count") {
    const totalUsage = payload?.info?.total_token_usage || payload?.info?.totalTokenUsage;
    if (totalUsage) {
      mergeTokenTotals(totals, totalUsage, "max");
    } else {
      const lastUsage = payload?.info?.last_token_usage || payload?.info?.lastTokenUsage;
      mergeTokenTotals(totals, lastUsage, "add");
    }
  }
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
  const stats: Required<NonNullable<SessionDigest["stats"]>> = {
    userMessages: 0,
    assistantMessages: 0,
    assistantReasoning: 0,
    toolCalls: 0,
    toolOutputs: 0,
    customToolCalls: 0,
    customToolOutputs: 0,
    images: 0,
    inputTextParts: 0,
    outputTextParts: 0
  };
  const pendingUserMessages: Array<{ text: string; ts?: string }> = [];
  let pendingUserCount = 0;
  let pendingImageCount = 0;
  let seenResponseUser = false;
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

    const payload = obj?.payload;
    const ts = pickTimestamp(obj);

    if (!workingDirectory) {
      workingDirectory =
        obj?.environment?.cwd ||
        obj?.cwd ||
        obj?.workingDirectory ||
        payload?.cwd ||
        payload?.workingDirectory;
    }

    accumulateTotals(totals, obj);

    if (obj.type === "event_msg") {
      const payloadType = payload?.type;
      if (payloadType === "token_count") {
        continue;
      }
      if (payloadType === "user_message") {
        stats.userMessages += 1;
        pendingUserCount += 1;
        if (Array.isArray(payload?.images)) {
          stats.images += payload.images.length;
          pendingImageCount += payload.images.length;
        }
        if (typeof payload?.message === "string") {
          pendingUserMessages.push({ text: payload.message, ts });
        }
        continue;
      }
      if (payloadType === "agent_reasoning" || payloadType === "reasoning") {
        stats.assistantReasoning += 1;
        continue;
      }
    }

    if (obj.type === "turn_context" && payload?.cwd && !workingDirectory) {
      workingDirectory = payload.cwd;
    }

    if (obj.type === "response_item" && payload) {
      const payloadType = payload.type;
      if (payloadType === "message") {
        const role = payload.role;
        const { text, inputTextParts, outputTextParts, imageParts } = extractTextFromContent(payload.content);
        stats.images += imageParts;
        stats.inputTextParts += inputTextParts;
        stats.outputTextParts += outputTextParts;
        if (role === "user") {
          seenResponseUser = true;
          stats.userMessages += 1;
          if (text) {
            items.push({
              kind: "user_prompt",
              text: redactText(truncate(text, MAX_TEXT), {
                redactUrls: params.redactUrls,
                redactSecrets: params.redactSecrets
              }),
              ts
            });
          }
        } else if (role === "assistant") {
          stats.assistantMessages += 1;
          if (text) {
            items.push({
              kind: "assistant_summary",
              text: redactText(truncate(text, MAX_TEXT), {
                redactUrls: params.redactUrls,
                redactSecrets: params.redactSecrets
              }),
              ts
            });
          }
        }
        continue;
      }
      if (payloadType === "reasoning") {
        stats.assistantReasoning += 1;
        continue;
      }
      if (payloadType === "function_call") {
        stats.toolCalls += 1;
        const toolCall = extractToolCallFromPayload(payload);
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
        continue;
      }
      if (payloadType === "function_call_output") {
        stats.toolOutputs += 1;
        continue;
      }
      if (payloadType === "custom_tool_call") {
        stats.customToolCalls += 1;
        const toolCall = extractToolCallFromPayload(payload);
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
        continue;
      }
      if (payloadType === "custom_tool_call_output") {
        stats.customToolOutputs += 1;
        continue;
      }
      if (payloadType === "agent_reasoning") {
        stats.assistantReasoning += 1;
        continue;
      }
      if (payloadType === "ghost_snapshot") {
        continue;
      }
    }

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

  if (!seenResponseUser && pendingUserMessages.length) {
    for (const entry of pendingUserMessages) {
      items.push({
        kind: "user_prompt",
        text: redactText(truncate(entry.text, MAX_TEXT), {
          redactUrls: params.redactUrls,
          redactSecrets: params.redactSecrets
        }),
        ts: entry.ts
      });
    }
  } else if (seenResponseUser && pendingUserCount) {
    stats.userMessages = Math.max(0, (stats.userMessages || 0) - pendingUserCount);
    stats.images = Math.max(0, (stats.images || 0) - pendingImageCount);
  }

  return {
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    sessionId: params.sessionId,
    date: params.date,
    rolloutPath: params.rolloutPath,
    workingDirectory,
    items,
    totals,
    stats
  };
}

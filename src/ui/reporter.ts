import boxen from "boxen";
import { bold, cyan, dim, green, magenta, yellow } from "colorette";
import ora from "ora";
import { SingleBar, Presets } from "cli-progress";
import os from "node:os";

export type ReporterOptions = {
  plain?: boolean;
  verbose?: boolean;
  json?: boolean;
};

export type HeaderInfo = {
  model: string;
  reasoningEffort: string;
  engine: string;
  codexHome?: string;
  years?: number[];
  since?: string;
  until?: string;
  rangeLabel?: string;
};

export type ScanOverview = {
  sessionsFound: number;
  newOrChanged: number;
  ignored: number;
};

export type DigestOverview = {
  userMessages: number;
  assistantMessages: number;
  assistantReasoning: number;
  toolCalls: number;
  toolOutputs: number;
  customToolCalls: number;
  customToolOutputs: number;
  images: number;
  inputTextParts: number;
  outputTextParts: number;
  tokens: {
    input: number;
    cachedInput: number;
    output: number;
    reasoning: number;
    tool: number;
    total: number;
  };
};

export type EndSummary = {
  skills: number;
  prompts: number;
  skipped: number;
  reportPath?: string;
  outputPaths?: string[];
};

export type ProgressExtras = {
  detail?: string;
  extra?: string;
};

export type ProgressHandle = {
  update: (value: number, extras?: ProgressExtras) => void;
  stop: (summary?: string) => void;
};

export type SpinnerHandle = {
  succeed: (text?: string) => void;
  fail: (text?: string) => void;
  stop: (text?: string) => void;
};

export type Reporter = {
  isFancy: boolean;
  header: (info: HeaderInfo) => void;
  section: (title: string) => void;
  scanOverview: (overview: ScanOverview) => void;
  digestOverview: (overview: DigestOverview) => void;
  info: (message: string) => void;
  warn: (message: string) => void;
  error: (message: string) => void;
  startProgress: (label: string, total: number) => ProgressHandle;
  startSpinner: (label: string) => SpinnerHandle;
  suggested: (titles: string[]) => void;
  endSummary: (summary: EndSummary) => void;
};

const identity = (value: string) => value;

function formatCompact(value: number): string {
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1
  }).format(value);
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-US").format(value);
}

function formatTokens(value: number): string {
  return formatCompact(value);
}

function shortenPath(p?: string): string {
  if (!p) return "";
  const home = os.homedir();
  let display = p.startsWith(home) ? `~${p.slice(home.length)}` : p;
  const max = 60;
  if (display.length <= max) return display;
  return `${display.slice(0, 24)}...${display.slice(-24)}`;
}

export function createReporter(opts: ReporterOptions = {}): Reporter {
  const isJson = Boolean(opts.json);
  const isFancy = Boolean(process.stdout.isTTY && !opts.plain && !opts.verbose && !isJson);
  const color = isFancy ? { bold, cyan, dim, green, magenta, yellow } : {
    bold: identity,
    cyan: identity,
    dim: identity,
    green: identity,
    magenta: identity,
    yellow: identity
  };

  const emitJson = (event: string, data: Record<string, unknown>) => {
    console.log(JSON.stringify({ event, ...data }));
  };

  if (isJson) {
    return {
      isFancy: false,
      header: (info) => emitJson("header", info as any),
      section: (title) => emitJson("section", { title }),
      scanOverview: (overview) => emitJson("scan_overview", overview as any),
      digestOverview: (overview) => emitJson("session_metrics", overview as any),
      info: (message) => emitJson("log", { level: "info", message }),
      warn: (message) => emitJson("log", { level: "warn", message }),
      error: (message) => emitJson("log", { level: "error", message }),
      startProgress: (label, total) => {
        emitJson("progress_start", { stage: label, total });
        return {
          update: (value, extras) => {
            if (value === total || value % 50 === 0 || value === 1) {
              emitJson("progress", { stage: label, value, total, ...extras });
            }
          },
          stop: (summary) => emitJson("progress_end", { stage: label, total, summary })
        };
      },
      startSpinner: (label) => {
        emitJson("spinner_start", { label });
        return {
          succeed: (text) => emitJson("spinner_end", { label, status: "ok", text }),
          fail: (text) => emitJson("spinner_end", { label, status: "error", text }),
          stop: (text) => emitJson("spinner_end", { label, status: "stop", text })
        };
      },
      suggested: (titles) => emitJson("suggested", { titles }),
      endSummary: (summary) => emitJson("run_summary", summary as any)
    };
  }

  const header = (info: HeaderInfo) => {
    const icon = "*";
    const title = `${icon} Codex Skill Extractor`;
    const tagline = "Turn your Codex history into reusable skills & prompts";
    const config = `Model: ${info.model}  |  Reasoning: ${info.reasoningEffort}  |  Engine: ${info.engine}`;
    let range = "";
    if (info.rangeLabel) {
      range = `Range: ${info.rangeLabel}`;
    } else if (info.since || info.until) {
      const today = new Date().toISOString().slice(0, 10);
      if (info.since && info.until) {
        if (info.since === info.until) {
          range = `Range: ${info.since}`;
        } else if (info.until === today) {
          range = `Range: ${info.since} -> today (${info.until})`;
        } else {
          range = `Range: ${info.since} -> ${info.until}`;
        }
      } else if (info.since) {
        range = `Range: ${info.since} -> now`;
      } else if (info.until) {
        range = `Range: start -> ${info.until}`;
      }
    } else if (info.years && info.years.length) {
      range = `Range: ${info.years.join(",")}`;
    }
    const codexHome = info.codexHome ? `Codex: ${shortenPath(info.codexHome)}` : "";

    const lines = [color.bold(title), color.dim(tagline), color.dim(config)];
    if (range) lines.push(color.dim(range));
    if (codexHome) lines.push(color.dim(codexHome));

    if (isFancy) {
      console.log(
        boxen(lines.join("\n"), {
          padding: { top: 1, bottom: 1, left: 2, right: 2 },
          borderStyle: "classic",
          borderColor: "cyan"
        })
      );
      return;
    }
    console.log(lines.join("\n"));
  };

  const section = (title: string) => {
    console.log(`\n${color.bold(title)}`);
    if (isFancy) {
      console.log(color.dim("-".repeat(Math.min(64, Math.max(12, title.length + 4)))));
    }
  };

  const scanOverview = (overview: ScanOverview) => {
    const line = `Sessions found: ${formatNumber(overview.sessionsFound)}  |  New/changed: ${formatNumber(overview.newOrChanged)}  |  Ignored: ${formatNumber(overview.ignored)}`;
    console.log(`  ${line}`);
  };

  const digestOverview = (overview: DigestOverview) => {
    const totalTurns = overview.userMessages + overview.assistantMessages;
    const messageLine = `Turns: ${formatNumber(totalTurns)} | user ${formatNumber(overview.userMessages)} | assistant ${formatNumber(overview.assistantMessages)} | reasoning items ${formatNumber(overview.assistantReasoning)}`;
    let toolLine = `Tool calls: ${formatNumber(overview.toolCalls)}`;
    if (overview.toolOutputs > 0) toolLine += ` (outputs ${formatNumber(overview.toolOutputs)})`;
    if (overview.customToolCalls > 0 || overview.customToolOutputs > 0) {
      toolLine += ` | custom tools ${formatNumber(overview.customToolCalls)}`;
      if (overview.customToolOutputs > 0) toolLine += ` (outputs ${formatNumber(overview.customToolOutputs)})`;
    }
    const mediaLine = `Images: ${formatNumber(overview.images)} | Text parts: in ${formatNumber(overview.inputTextParts)} | out ${formatNumber(overview.outputTextParts)}`;
    const tokenLine = `Tokens: input ${formatTokens(overview.tokens.input)} (cached ${formatTokens(overview.tokens.cachedInput)}) | output ${formatTokens(overview.tokens.output)} | reasoning ${formatTokens(overview.tokens.reasoning)} | tool ${formatTokens(overview.tokens.tool)} | total ${formatTokens(overview.tokens.total)}`;
    console.log(`  ${messageLine}`);
    console.log(`  ${toolLine}`);
    console.log(`  ${mediaLine}`);
    console.log(`  ${tokenLine}`);
    if (overview.tokens.total === 0 && overview.tokens.input === 0 && overview.tokens.output === 0) {
      console.log(`  ${color.dim("Notes: token counts missing in cache; rerun with --reset-cache to recompute.")}`);
    } else {
      console.log(`  ${color.dim("Notes: token and message counts are derived from session logs and may omit hidden/internal data.")}`);
    }
  };

  const info = (message: string) => {
    console.log(`  ${message}`);
  };

  const warn = (message: string) => {
    console.warn(`  ${color.yellow(message)}`);
  };

  const error = (message: string) => {
    console.error(`  ${color.yellow(message)}`);
  };

  const startProgress = (label: string, total: number): ProgressHandle => {
    if (!isFancy || total <= 0) {
      console.log(`  ${label} ${total > 0 ? `(0/${formatNumber(total)})` : ""}`);
      return {
        update: (value, extras) => {
          if (value === total || value % 50 === 0 || value === 1) {
            const detail = extras?.detail ? ` | ${extras.detail}` : "";
            const extra = extras?.extra ? ` | ${extras.extra}` : "";
            console.log(`  ${label}: ${formatNumber(value)}/${formatNumber(total)}${detail}${extra}`);
          }
        },
        stop: (summary) => {
          if (summary) console.log(`  ${summary}`);
        }
      };
    }

    const bar = new SingleBar({
      format: `${color.cyan("{stage}")} |{bar}| {value}/{total} {extra}`,
      barCompleteChar: "#",
      barIncompleteChar: "-",
      hideCursor: true,
      forceRedraw: true,
      clearOnComplete: false,
      stopOnComplete: false,
      fps: 8
    }, Presets.shades_classic);

    bar.start(total, 0, { stage: label, extra: "" });
    return {
      update: (value, extras) => {
        const detail = extras?.detail ? `| ${extras.detail} ` : "";
        const extra = extras?.extra ? `${extras.extra}` : "";
        const composed = `${detail}${extra}`.trim();
        bar.update(value, { stage: label, extra: composed ? ` ${composed}` : "" });
      },
      stop: (summary) => {
        bar.stop();
        if (summary) console.log(`  ${summary}`);
      }
    };
  };

  const startSpinner = (label: string): SpinnerHandle => {
    if (!isFancy) {
      console.log(`  ${label}...`);
      return {
        succeed: (text) => { if (text) console.log(`  ${text}`); },
        fail: (text) => { if (text) console.log(`  ${text}`); },
        stop: (text) => { if (text) console.log(`  ${text}`); }
      };
    }
    const spinner = ora({
      text: label,
      spinner: {
        interval: 80,
        frames: ["-", "\\", "|", "/"]
      }
    }).start();
    return {
      succeed: (text) => spinner.succeed(text || label),
      fail: (text) => spinner.fail(text || label),
      stop: (text) => spinner.stopAndPersist({ text: text || label })
    };
  };

  const suggested = (titles: string[]) => {
    if (!titles.length) return;
    const list = titles.slice(0, 3).map((t) => `"${t}"`).join(", ");
    console.log(`  ${color.magenta("Suggested now:")} ${list}`);
  };

  const endSummary = (summary: EndSummary) => {
    console.log("\n" + color.bold("Run summary"));
    console.log(`  Generated: ${formatNumber(summary.skills)} skills | ${formatNumber(summary.prompts)} prompts | ${formatNumber(summary.skipped)} skipped`);
    if (summary.outputPaths && summary.outputPaths.length) {
      console.log(`  Written to: ${summary.outputPaths.map((p) => shortenPath(p)).join(", ")}`);
    }
    if (summary.reportPath) {
      console.log(`  Report: ${shortenPath(summary.reportPath)}`);
    }
    console.log(`  ${color.green("Next: restart Codex to load new skills/prompts.")}`);
  };

  return {
    isFancy,
    header,
    section,
    scanOverview,
    digestOverview,
    info,
    warn,
    error,
    startProgress,
    startSpinner,
    suggested,
    endSummary
  };
}

import pino from "pino";

export type LogLevel = "fatal" | "error" | "warn" | "info" | "debug" | "trace";
export type Logger = ReturnType<typeof pino>;

export function createLogger(opts: { verbose?: boolean; json?: boolean } = {}): Logger {
  const level: LogLevel = opts.verbose ? "debug" : "info";
  const enabled = Boolean(opts.verbose || opts.json);
  return pino({ level, enabled });
}

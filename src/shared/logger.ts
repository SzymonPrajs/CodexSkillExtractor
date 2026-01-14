import pino from "pino";

export type LogLevel = "fatal" | "error" | "warn" | "info" | "debug" | "trace";
export type Logger = ReturnType<typeof pino>;

export function createLogger(opts: { verbose?: boolean } = {}): Logger {
  const level: LogLevel = opts.verbose ? "debug" : "info";
  return pino({ level });
}

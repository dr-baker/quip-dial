export type LogLevel = "info" | "warn" | "error";

export interface LogContext {
  [key: string]: unknown;
}

export function logEvent(level: LogLevel, event: string, context: LogContext = {}): void {
  const payload = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    event,
    ...context
  });
  const stream = level === "error" ? process.stderr : process.stdout;
  stream.write(`${payload}\n`);
}

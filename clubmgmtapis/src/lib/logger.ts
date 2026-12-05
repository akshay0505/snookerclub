import { createRequire } from "node:module";
import { pino, type Logger } from "pino";

/**
 * pino-pretty is a dev dependency, so it is absent from the production image. Pretty logs are
 * only used when it can actually be loaded; otherwise logs stay JSON instead of crashing at start.
 */
function prettyAvailable(): boolean {
  try {
    createRequire(import.meta.url).resolve("pino-pretty");
    return true;
  } catch {
    return false;
  }
}

export function createLogger(level: string, pretty = false): Logger {
  const usePretty = pretty && prettyAvailable();
  return pino({
    level,
    redact: {
      paths: [
        "req.headers.cookie",
        "req.headers.authorization",
        'res.headers["set-cookie"]',
        "*.password",
        "*.currentPassword",
        "*.newPassword",
        "*.temporaryPassword",
        "*.passwordHash",
      ],
      censor: "[redacted]",
    },
    ...(usePretty ? { transport: { target: "pino-pretty", options: { singleLine: true } } } : {}),
  });
}

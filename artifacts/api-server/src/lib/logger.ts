import pino from "pino";
import { sanitizeTelemetryText, sanitizeTelemetryValue } from "@workspace/access/analytics-privacy";

const isProduction = process.env.NODE_ENV === "production";

/**
 * Last-mile protection on Pino's serialized COPY, after error/request serializers.
 * This covers message, stack, cause and nested config URLs without ever touching
 * the Error, request, auth headers or other live application objects.
 */
export const telemetryLogHooks: NonNullable<pino.LoggerOptions["hooks"]> = {
  streamWrite(line) {
    try {
      const record = JSON.parse(line);
      const safe = sanitizeTelemetryValue(record) as Record<string, any>;
      // Known server-owned identity fields are not auth credentials. Keep their
      // diagnostic contract; generic nested session/token fields stay removed.
      if (typeof record.clerkUserId === "string") {
        safe.clerkUserId = sanitizeTelemetryText(record.clerkUserId);
      }
      if (safe.analytics?.ctx && typeof record.analytics?.ctx?.sessionId === "string") {
        safe.analytics.ctx.sessionId = sanitizeTelemetryText(record.analytics.ctx.sessionId);
      }
      return `${JSON.stringify(safe)}\n`;
    } catch {
      // Never fall back to emitting an unsanitized line.
      return '{"level":50,"msg":"Unable to sanitize application log record"}\n';
    }
  },
};

/** Keep request logging pathname-only; forwarding still receives the original URL. */
export function serializeRequestForLog(req: {
  id?: unknown;
  method?: string;
  url?: string;
}) {
  return { id: req.id, method: req.method, url: req.url?.split("?")[0] };
}

export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  hooks: telemetryLogHooks,
  redact: [
    "req.headers.authorization",
    "req.headers.cookie",
    "res.headers['set-cookie']",
  ],
  ...(isProduction
    ? {}
    : {
        transport: {
          target: "pino-pretty",
          options: { colorize: true },
        },
      }),
});

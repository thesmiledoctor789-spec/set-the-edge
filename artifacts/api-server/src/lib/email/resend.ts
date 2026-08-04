import { ReplitConnectors } from "@replit/connectors-sdk";
import {
  type EmailProvider,
  type SendEmailInput,
  type SendEmailResult,
  getFromAddress,
} from "./provider";
import { logger } from "../logger";

const connectors = new ReplitConnectors();

async function resendFetch(path: string, body: unknown): Promise<any> {
  const response = await connectors.proxy("resend", path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // non-JSON error body
  }
  if (!response.ok) {
    const message = json?.message || json?.error || `Resend error ${response.status}`;
    throw new Error(message);
  }
  return json;
}

export class ResendProvider implements EmailProvider {
  readonly name = "resend";

  async send(input: SendEmailInput): Promise<SendEmailResult> {
    try {
      const json = await resendFetch("/emails", {
        from: getFromAddress(),
        to: [input.to],
        subject: input.subject,
        html: input.html,
      });
      return { ok: true, id: json?.id };
    } catch (err: any) {
      logger.error({ err: err?.message, to: input.to }, "[email] resend send failed");
      return { ok: false, error: err?.message ?? "send failed" };
    }
  }

  async sendBatch(inputs: SendEmailInput[]): Promise<SendEmailResult[]> {
    if (inputs.length === 0) return [];
    if (inputs.length > 100) {
      throw new Error("Resend batch limit is 100 emails per call");
    }
    try {
      const from = getFromAddress();
      const json = await resendFetch(
        "/emails/batch",
        inputs.map((i) => ({ from, to: [i.to], subject: i.subject, html: i.html })),
      );
      const ids: Array<{ id?: string }> = json?.data ?? [];
      return inputs.map((_, idx) => ({ ok: true, id: ids[idx]?.id }));
    } catch (err: any) {
      logger.error({ err: err?.message, count: inputs.length }, "[email] resend batch failed");
      return inputs.map(() => ({ ok: false, error: err?.message ?? "batch send failed" }));
    }
  }
}

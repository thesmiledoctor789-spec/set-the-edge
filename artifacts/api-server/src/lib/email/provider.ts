/**
 * Email provider abstraction. The rest of the app depends only on this
 * interface — never on a specific provider. Add new providers (SendGrid,
 * Postmark, SES, Mailgun) by implementing EmailProvider and extending
 * getEmailProvider().
 */

export interface SendEmailInput {
  to: string;
  subject: string;
  html: string;
}

export interface SendEmailResult {
  ok: boolean;
  id?: string;
  error?: string;
}

export interface EmailProvider {
  readonly name: string;
  send(input: SendEmailInput): Promise<SendEmailResult>;
  /** Send up to 100 emails in one call. Returns per-email results in order. */
  sendBatch(inputs: SendEmailInput[]): Promise<SendEmailResult[]>;
}

import { ResendProvider } from "./resend";

let provider: EmailProvider | null = null;

export function getEmailProvider(): EmailProvider {
  if (!provider) {
    const which = (process.env.EMAIL_PROVIDER ?? "resend").toLowerCase();
    switch (which) {
      case "resend":
        provider = new ResendProvider();
        break;
      default:
        throw new Error(`Unknown EMAIL_PROVIDER "${which}"`);
    }
  }
  return provider;
}

/** Sender identity. Override with EMAIL_FROM once a domain is verified in Resend. */
export function getFromAddress(): string {
  return process.env.EMAIL_FROM ?? "Set the Edge <onboarding@resend.dev>";
}

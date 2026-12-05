import "server-only";

/**
 * Provider-independent transactional email contract.
 *
 * An adapter receives a message that has already been validated and returns a
 * structured outcome. It must never throw for a provider refusal: a refused
 * message is a result, not an exception, so the caller can record it and tell
 * the user the truth. Credentials live in the adapter's closure and are never
 * returned, logged or included in an error.
 */

export type EmailPurpose =
  "email_verification" | "password_reset" | "security_notice" | "organisation_invitation";

export interface OutboundEmail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly purpose: EmailPurpose;
  /** Stable per message, so a retry after a timeout cannot duplicate delivery. */
  readonly idempotencyKey: string;
}

export interface ProviderSendResult {
  readonly delivered: boolean;
  /** Provider-side identifier when the provider returned one. */
  readonly messageId?: string | undefined;
  /** Short machine code such as `rate_limited` or `http_422`; never a body. */
  readonly errorCode?: string | undefined;
  readonly retryable: boolean;
  readonly attempts: number;
}

export interface ProviderSendContext {
  readonly signal: AbortSignal;
}

export interface EmailProviderAdapter {
  readonly name: string;
  send(message: OutboundEmail, context: ProviderSendContext): Promise<ProviderSendResult>;
}

/** Header injection is the one thing every adapter must refuse. */
export function assertHeaderSafe(message: OutboundEmail): void {
  for (const value of [message.to, message.subject]) {
    if (/[\r\n]/.test(value)) {
      throw new Error("Refusing to send a message with header injection characters.");
    }
  }
}

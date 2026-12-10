import { devEmailOutbox } from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';

/**
 * Email delivery is provider-agnostic. No provider is implemented in this
 * milestone, so the default provider reports honestly that nothing was sent.
 * The development outbox stores the message (including one-time links) in the
 * database and must be explicitly enabled; it never claims to have emailed.
 */
export type EmailKind = 'verify_email' | 'password_reset' | 'organisation_invitation';

export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  kind: EmailKind;
};

export type EmailDelivery = {
  delivered: boolean;
  provider: string;
  reason?: string;
};

export interface EmailProvider {
  readonly name: string;
  send(message: EmailMessage): Promise<EmailDelivery>;
}

export const EMAIL_NOT_CONFIGURED_REASON =
  'No email provider is configured in this environment, so no message was sent.';

export type EmailProviderDescription = {
  provider: string;
  /** True only when a real delivery channel is configured. */
  configured: boolean;
  reason?: string;
};

class NotConfiguredProvider implements EmailProvider {
  readonly name = 'not-configured';

  async send(): Promise<EmailDelivery> {
    return { delivered: false, provider: this.name, reason: EMAIL_NOT_CONFIGURED_REASON };
  }
}

class UnavailableProvider implements EmailProvider {
  constructor(
    readonly name: string,
    private readonly reason: string,
  ) {}

  async send(): Promise<EmailDelivery> {
    return { delivered: false, provider: this.name, reason: this.reason };
  }
}

class OutboxProvider implements EmailProvider {
  readonly name = 'outbox';

  constructor(private readonly db: AppDatabase) {}

  async send(message: EmailMessage): Promise<EmailDelivery> {
    await this.db.insert(devEmailOutbox).values({
      recipientEmail: message.to,
      subject: message.subject,
      bodyText: message.text,
      kind: message.kind,
    });

    return {
      delivered: false,
      provider: this.name,
      reason:
        'Development outbox: the message was stored in dev_email_outbox for testing and was not emailed.',
    };
  }
}

export function describeEmailProvider(
  env: Record<string, string | undefined> = process.env,
): EmailProviderDescription {
  const configured = (env.EMAIL_PROVIDER ?? '').trim().toLowerCase();

  if (!configured) {
    return { provider: 'not-configured', configured: false, reason: EMAIL_NOT_CONFIGURED_REASON };
  }

  if (configured === 'outbox') {
    if (env.ALLOW_EMAIL_OUTBOX !== 'true') {
      return {
        provider: 'outbox',
        configured: false,
        reason:
          'The development outbox is disabled. Set ALLOW_EMAIL_OUTBOX=true in development or tests only.',
      };
    }
    return {
      provider: 'outbox',
      configured: false,
      reason: 'Development outbox enabled: messages are stored, not emailed.',
    };
  }

  return {
    provider: configured,
    configured: false,
    reason: `Email provider "${configured}" is not implemented in this build, so no message was sent.`,
  };
}

export function getEmailProvider(
  db: AppDatabase,
  env: Record<string, string | undefined> = process.env,
): EmailProvider {
  const description = describeEmailProvider(env);

  if (description.provider === 'outbox' && env.ALLOW_EMAIL_OUTBOX === 'true') {
    return new OutboxProvider(db);
  }
  if (description.provider === 'not-configured') {
    return new NotConfiguredProvider();
  }
  return new UnavailableProvider(
    description.provider,
    description.reason ?? EMAIL_NOT_CONFIGURED_REASON,
  );
}

export async function sendEmail(
  db: AppDatabase,
  message: EmailMessage,
  env: Record<string, string | undefined> = process.env,
): Promise<EmailDelivery> {
  return getEmailProvider(db, env).send(message);
}

export function buildEmailBody(lines: string[]): string {
  return [
    ...lines,
    '',
    'CARAVAN never asks for your password by email.',
    'If you did not request this message, you can ignore it.',
  ].join('\n');
}

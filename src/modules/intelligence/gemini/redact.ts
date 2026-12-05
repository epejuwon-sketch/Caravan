import "server-only";

/**
 * Secret redaction for anything that may reach a log, an error message or a
 * response body. Provider errors sometimes echo the credential back, so every
 * string that leaves the intelligence module passes through here first.
 */

const REDACTED = "[redacted]";

export function redactSecrets(
  input: string,
  secrets: readonly (string | null | undefined)[] = [],
): string {
  let output = input;
  for (const secret of secrets) {
    if (!secret || secret.length < 8) continue;
    output = output.split(secret).join(REDACTED);
  }
  // Provider key shapes that can appear even when we did not pass one in.
  output = output.replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, REDACTED);
  output = output.replace(/\bAQ\.[0-9A-Za-z_.-]{20,}\b/g, REDACTED);
  output = output.replace(/([?&]key=)[^&\s"']+/gi, `$1${REDACTED}`);
  output = output.replace(
    /(x-goog-api-key["']?\s*[:=]\s*)["']?[^"',\s]+/gi,
    `$1${REDACTED}`,
  );
  output = output.replace(/(Bearer\s+)[A-Za-z0-9._-]{10,}/g, `$1${REDACTED}`);
  return output;
}

/** A short, safe message for a client response. */
export function safeMessage(
  error: unknown,
  secrets: readonly (string | null | undefined)[] = [],
) {
  const raw = error instanceof Error ? error.message : String(error ?? "Unknown error");
  return redactSecrets(raw, secrets).slice(0, 300);
}

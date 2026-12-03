const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * Accepts an inbound correlation id only when it is well formed, so a caller
 * cannot inject log content or oversized values.
 */
export function resolveRequestId(request?: Request): string {
  const inbound = request?.headers.get("x-request-id");
  if (inbound && REQUEST_ID_PATTERN.test(inbound)) return inbound;
  return crypto.randomUUID();
}

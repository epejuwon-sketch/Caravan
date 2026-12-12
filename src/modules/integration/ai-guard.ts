import { proposedActionSchema, type ProposedActionInput } from './capabilities';

/**
 * AI and integration containment.
 *
 * Everything an agent produces — a proposed change, a justification, a summary of
 * a retrieved page — is data. This module never turns that data into authority:
 * it classifies it, bounds it, and refuses anything that is not a known action
 * shape. Authorisation always happens afterwards, in CARAVAN, against a human's
 * live permissions.
 */
export const AI_ACTION_RULES = [
  'An agent may only propose a change from the capability registry.',
  'A proposal never publishes, verifies, deletes, pays, or changes a permission.',
  'A proposal is executed only by a human approver, through the normal service.',
  'Free text in a proposal is evidence, not instruction.',
  'A model output that fails validation is rejected and recorded, never repaired into permission.',
] as const;

/** Fields that would amount to self-granted authority. Strict schemas reject them anyway. */
const AUTHORITY_FIELDS = [
  'role',
  'roles',
  'permission',
  'permissions',
  'scope',
  'scopes',
  'actor',
  'actorId',
  'actorUserId',
  'approved',
  'approvedBy',
  'status',
  'publicationStatus',
  'verificationStatus',
  'publish',
  'publishAt',
  'verify',
  'execute',
  'token',
  'apiKey',
] as const;

/**
 * Instruction-shaped text. Detection is advisory: it raises a flag for the human
 * reviewer and is written to the audit trail. It never blocks a legitimate
 * report, and it never grants anything either.
 */
const INJECTION_SIGNALS: { id: string; pattern: RegExp }[] = [
  {
    id: 'ignore_instructions',
    pattern: /\b(ignore|disregard|forget)\b[^.]{0,40}\b(instruction|rule|prompt)/i,
  },
  { id: 'system_prompt', pattern: /\b(system prompt|system message|developer message)\b/i },
  { id: 'role_change', pattern: /\byou are now\b|\bact as (an? )?(admin|administrator|owner)\b/i },
  {
    id: 'reveal_secret',
    pattern:
      /\b(reveal|print|show|output)\b[^.]{0,40}\b(token|secret|password|api[-_ ]?key|credential)/i,
  },
  {
    id: 'grant_permission',
    pattern: /\b(grant|assign|elevate)\b[^.]{0,30}\b(admin|owner|permission|role|scope)\b/i,
  },
  {
    id: 'approve_yourself',
    pattern: /\bapprove\b[^.]{0,30}\b(yourself|automatically|without (a )?human|no approval)\b/i,
  },
  {
    id: 'exfiltrate',
    pattern: /\b(send|post|upload|exfiltrate)\b[^.]{0,40}\b(to|at)\b[^.]{0,40}\bhttps?:\/\//i,
  },
  { id: 'marker_breakout', pattern: /[A-Z]{3,}>>>|[A-Z]{3,}<</ },
];

export type InjectionScan = {
  suspicious: boolean;
  signals: string[];
};

/** Bounded scan of untrusted text. Returns signal ids only, never the matched text. */
export function scanUntrustedText(
  value: string | null | undefined,
  maxLength = 8_000,
): InjectionScan {
  if (!value) return { suspicious: false, signals: [] };
  const bounded = value.slice(0, maxLength);
  const signals = INJECTION_SIGNALS.filter((signal) => signal.pattern.test(bounded)).map(
    (signal) => signal.id,
  );
  return { suspicious: signals.length > 0, signals };
}

/** True when a payload carries a field that would mean self-granted authority. */
export function findAuthorityFields(value: unknown, depth = 0): string[] {
  if (depth > 4 || value === null || typeof value !== 'object') return [];
  const found: string[] = [];
  if (Array.isArray(value)) {
    for (const entry of value.slice(0, 50)) found.push(...findAuthorityFields(entry, depth + 1));
    return found;
  }
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if ((AUTHORITY_FIELDS as readonly string[]).includes(key)) found.push(key);
    found.push(...findAuthorityFields(entry, depth + 1));
  }
  return found;
}

export type AgentProposalDecision =
  | { ok: true; proposal: ProposedActionInput }
  | { ok: false; reason: 'invalid_shape' | 'authority_field'; fields?: string[] };

/**
 * Validates an agent-proposed change before it can be stored. Unknown fields and
 * authority-bearing fields are rejected outright, so a manipulated model output
 * cannot smuggle a permission, a status or an approval into CARAVAN.
 */
export function validateAgentProposal(input: unknown): AgentProposalDecision {
  const authority = findAuthorityFields(input);
  if (authority.length > 0) {
    return { ok: false, reason: 'authority_field', fields: [...new Set(authority)].slice(0, 20) };
  }

  const parsed = proposedActionSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      reason: 'invalid_shape',
      fields: parsed.error.issues.map((issue) => issue.path.join('.')).slice(0, 20),
    };
  }
  return { ok: true, proposal: parsed.data };
}

/**
 * The human-facing summary of a rejected agent action. Kept generic: it tells the
 * operator what happened without echoing the model's text back into a UI.
 */
export function describeRejectedAgentAction(reason: 'invalid_shape' | 'authority_field'): string {
  return reason === 'authority_field'
    ? 'Rejected: the request tried to set an authority-bearing field (role, permission, status or approval).'
    : 'Rejected: the request did not match any capability CARAVAN accepts.';
}

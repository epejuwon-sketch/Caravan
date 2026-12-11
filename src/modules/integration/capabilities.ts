/**
 * The complete list of things an integration may ask CARAVAN to do.
 *
 * This registry is the allowlist. A capability that is not here does not exist,
 * whatever a caller sends. Each entry states its scope, its data classification,
 * its rate limit and whether it can write. `requiresApproval` marks a capability
 * whose effect is never applied directly: it creates a proposed action a human
 * must decide.
 */
import { z } from 'zod';

export const INTEGRATION_SCOPES = [
  'health:read',
  'opportunities:read',
  'organisations:read',
  'applications:read',
  'documents:read',
  'opportunities:write',
  'actions:propose',
] as const;

export type IntegrationScope = (typeof INTEGRATION_SCOPES)[number];

export function isIntegrationScope(value: string): value is IntegrationScope {
  return (INTEGRATION_SCOPES as readonly string[]).includes(value);
}

/** How much a response can reveal. Used to keep a scope from over-reaching. */
export const DATA_CLASSIFICATIONS = ['public', 'internal', 'confidential', 'financial'] as const;
export type DataClassification = (typeof DATA_CLASSIFICATIONS)[number];

export type Capability = {
  readonly id: string;
  readonly description: string;
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly scope: IntegrationScope;
  readonly dataClassification: DataClassification;
  readonly rateLimit: { readonly limit: number; readonly windowMs: number };
  /** True when the capability creates a proposed action instead of applying a change. */
  readonly requiresApproval: boolean;
  readonly enabled: boolean;
};

const MINUTE = 60_000;

export const CAPABILITIES = [
  {
    id: 'health.read',
    description: 'Report real integration and database status for this principal.',
    method: 'GET',
    path: '/api/v1/health',
    scope: 'health:read',
    dataClassification: 'internal',
    rateLimit: { limit: 120, windowMs: MINUTE },
    requiresApproval: false,
    enabled: true,
  },
  {
    id: 'opportunities.list',
    description: 'List published, verified, unexpired opportunities.',
    method: 'GET',
    path: '/api/v1/opportunities',
    scope: 'opportunities:read',
    dataClassification: 'public',
    rateLimit: { limit: 120, windowMs: MINUTE },
    requiresApproval: false,
    enabled: true,
  },
  {
    id: 'opportunities.read',
    description: 'Read one published opportunity and its stated eligibility requirements.',
    method: 'GET',
    path: '/api/v1/opportunities/{id}',
    scope: 'opportunities:read',
    dataClassification: 'public',
    rateLimit: { limit: 240, windowMs: MINUTE },
    requiresApproval: false,
    enabled: true,
  },
  {
    id: 'organisations.read',
    description: 'Read the organisation this principal is bound to.',
    method: 'GET',
    path: '/api/v1/organisations/{id}',
    scope: 'organisations:read',
    dataClassification: 'internal',
    rateLimit: { limit: 60, windowMs: MINUTE },
    requiresApproval: false,
    enabled: true,
  },
  {
    id: 'applications.list',
    description: 'List applications in the bound organisation. No notes, no documents.',
    method: 'GET',
    path: '/api/v1/organisations/{id}/applications',
    scope: 'applications:read',
    dataClassification: 'confidential',
    rateLimit: { limit: 60, windowMs: MINUTE },
    requiresApproval: false,
    enabled: true,
  },
  {
    id: 'documents.list',
    description: 'List document metadata in the bound organisation. Never file bytes.',
    method: 'GET',
    path: '/api/v1/documents',
    scope: 'documents:read',
    dataClassification: 'confidential',
    rateLimit: { limit: 60, windowMs: MINUTE },
    requiresApproval: false,
    enabled: true,
  },
  {
    id: 'actions.propose',
    description: 'Propose a change for human approval. Nothing is applied by this call.',
    method: 'POST',
    path: '/api/v1/actions',
    scope: 'actions:propose',
    dataClassification: 'internal',
    rateLimit: { limit: 30, windowMs: MINUTE },
    requiresApproval: true,
    enabled: true,
  },
] as const satisfies readonly Capability[];

export type CapabilityId = (typeof CAPABILITIES)[number]['id'];

export function findCapability(id: string): Capability | null {
  return CAPABILITIES.find((capability) => capability.id === id) ?? null;
}

/** Every capability a scope unlocks. Used by the administration UI and tests. */
export function capabilitiesForScopes(scopes: readonly string[]): Capability[] {
  return CAPABILITIES.filter((capability) => scopes.includes(capability.scope));
}

export type CapabilityDenial = 'unknown_capability' | 'capability_disabled' | 'scope_missing';

/**
 * Decides whether a principal holding `scopes` may use `capabilityId`.
 * Unknown ids are denied, never ignored.
 */
export function checkCapabilityAccess(input: {
  capabilityId: string;
  scopes: readonly string[];
}): { allowed: true; capability: Capability } | { allowed: false; reason: CapabilityDenial } {
  const capability = findCapability(input.capabilityId);
  if (!capability) return { allowed: false, reason: 'unknown_capability' };
  if (!capability.enabled) return { allowed: false, reason: 'capability_disabled' };
  if (!input.scopes.includes(capability.scope)) return { allowed: false, reason: 'scope_missing' };
  return { allowed: true, capability };
}

/** Strict write schemas. Unknown fields are rejected, so an injected extra field fails. */
export const draftOpportunitySchema = z
  .object({
    title: z.string().trim().min(5).max(200),
    summary: z.string().trim().max(400).optional(),
    description: z.string().trim().max(20_000).optional(),
    fundingType: z.string().trim().min(3).max(64),
    currencyCode: z
      .string()
      .trim()
      .regex(/^[A-Z]{3}$/)
      .optional(),
    amountFixed: z.string().trim().max(40).optional(),
    amountMin: z.string().trim().max(40).optional(),
    amountMax: z.string().trim().max(40).optional(),
    geographicScope: z.enum(['national', 'regional', 'continental', 'global']).optional(),
    countryCode: z
      .string()
      .trim()
      .regex(/^[A-Z]{2}$/)
      .optional(),
    applicantTypes: z.array(z.string().trim().min(2).max(32)).max(15).optional(),
    eligibilitySummary: z.string().trim().max(4_000).optional(),
    closesAt: z.iso.datetime({ offset: true }).optional(),
    deadlineTimezone: z.string().trim().max(64).optional(),
    officialUrl: z.url({ protocol: /^https?$/ }),
  })
  .strict();

export type DraftOpportunityInput = z.infer<typeof draftOpportunitySchema>;

/**
 * The only executable proposed action today. The patch is a fixed whitelist of
 * descriptive fields: it cannot carry a publication status, a verification
 * status, a permission, a role or an actor.
 */
export const draftUpdatePatchSchema = z
  .object({
    title: z.string().trim().min(5).max(200).optional(),
    summary: z.string().trim().max(400).optional(),
    description: z.string().trim().max(20_000).optional(),
    eligibilitySummary: z.string().trim().max(4_000).optional(),
    closesAt: z.iso.datetime({ offset: true }).optional(),
    officialUrl: z.url({ protocol: /^https?$/ }).optional(),
    currencyCode: z
      .string()
      .trim()
      .regex(/^[A-Z]{3}$/)
      .optional(),
    amountFixed: z.string().trim().max(40).optional(),
    amountMin: z.string().trim().max(40).optional(),
    amountMax: z.string().trim().max(40).optional(),
    applicantTypes: z.array(z.string().trim().min(2).max(32)).max(15).optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, 'A proposed change must alter something.');

export type DraftUpdatePatch = z.infer<typeof draftUpdatePatchSchema>;

/** Types of change an integration may propose. Each names its own payload schema. */
export const PROPOSED_ACTION_TYPES = [
  'opportunity.draft.create',
  'opportunity.draft.update.propose',
] as const;

export type ProposedActionType = (typeof PROPOSED_ACTION_TYPES)[number];

export const createDraftProposalSchema = z
  .object({
    capability: z.literal('opportunity.draft.create'),
    targetType: z.literal('none'),
    payload: draftOpportunitySchema,
    /** Why the change is needed. Free text from an agent: treated as data. */
    justification: z.string().trim().min(10).max(2_000),
  })
  .strict();

export const updateDraftProposalSchema = z
  .object({
    capability: z.literal('opportunity.draft.update.propose'),
    targetType: z.literal('opportunity'),
    targetId: z.uuid(),
    payload: draftUpdatePatchSchema,
    justification: z.string().trim().min(10).max(2_000),
  })
  .strict();

export const proposedActionSchema = z.discriminatedUnion('capability', [
  createDraftProposalSchema,
  updateDraftProposalSchema,
]);

export type ProposedActionInput = z.infer<typeof proposedActionSchema>;
export type CreateDraftProposal = z.infer<typeof createDraftProposalSchema>;
export type UpdateDraftProposal = z.infer<typeof updateDraftProposalSchema>;

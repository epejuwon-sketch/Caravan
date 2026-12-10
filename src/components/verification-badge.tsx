import type { VerificationStatus } from '@/server/db/schema/enums';
import { Badge, type BadgeVariant } from '@/components/ui/badge';

const LABELS: Record<VerificationStatus, { label: string; variant: BadgeVariant }> = {
  verified: { label: 'Verified source', variant: 'positive' },
  pending_review: { label: 'Pending review', variant: 'warning' },
  unverified: { label: 'Unverified', variant: 'muted' },
  stale: { label: 'Verification stale', variant: 'warning' },
  rejected: { label: 'Rejected', variant: 'danger' },
};

export function VerificationBadge({ status }: { status: VerificationStatus }) {
  const { label, variant } = LABELS[status];
  return <Badge variant={variant}>{label}</Badge>;
}

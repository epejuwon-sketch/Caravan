/**
 * Deadline states for the workspace.
 *
 * A deadline is always the opportunity's own recorded closing time. Nothing here
 * estimates, rounds or infers a date: a record without a closing date reports
 * that it has none.
 */
import { formatDeadlineWithZone } from '@/lib/datetime';

export type DeadlineState = 'none' | 'open' | 'due_soon' | 'past';

export const DUE_SOON_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

export function deadlineState(
  closesAt: Date | null | undefined,
  now: Date,
  dueSoonDays = DUE_SOON_DAYS,
): DeadlineState {
  if (!closesAt) return 'none';
  const remaining = closesAt.getTime() - now.getTime();
  if (remaining <= 0) return 'past';
  return remaining <= dueSoonDays * DAY_MS ? 'due_soon' : 'open';
}

/** Whole days left, rounded down, and never negative. */
export function daysRemaining(closesAt: Date | null | undefined, now: Date): number | null {
  if (!closesAt) return null;
  return Math.max(0, Math.floor((closesAt.getTime() - now.getTime()) / DAY_MS));
}

export function remainingLabel(closesAt: Date | null | undefined, now: Date): string {
  if (!closesAt) return 'No closing date stated';
  const remaining = closesAt.getTime() - now.getTime();

  if (remaining <= 0) {
    const days = Math.floor(Math.abs(remaining) / DAY_MS);
    if (days === 0) return 'Closed earlier today';
    return `Closed ${days} day${days === 1 ? '' : 's'} ago`;
  }

  const days = Math.floor(remaining / DAY_MS);
  const hours = Math.floor(remaining / (60 * 60 * 1000));
  if (days >= 1) return `${days} day${days === 1 ? '' : 's'} left`;
  if (hours >= 1) return `${hours} hour${hours === 1 ? '' : 's'} left`;
  const minutes = Math.max(1, Math.floor(remaining / (60 * 1000)));
  return `${minutes} minute${minutes === 1 ? '' : 's'} left`;
}

/** The provider's stated wall-clock time, in the provider's own timezone. */
export function deadlineLabel(
  closesAt: Date | null | undefined,
  timeZone: string | null | undefined,
): string {
  const formatted = formatDeadlineWithZone(closesAt, timeZone);
  if (!formatted) return 'No closing date stated';
  return `${formatted.date} (${formatted.zone})`;
}

export type DeadlineSortable = {
  closesAt: Date | null;
  status: string;
};

/**
 * Open applications first, soonest deadline first, records without a deadline
 * last. Archived and withdrawn applications sink below active work.
 */
export function sortByDeadline<T extends DeadlineSortable>(items: readonly T[]): T[] {
  const inactive = (status: string) => status === 'archived' || status === 'withdrawn';

  return items.slice().sort((a, b) => {
    const inactiveDelta = Number(inactive(a.status)) - Number(inactive(b.status));
    if (inactiveDelta !== 0) return inactiveDelta;

    const aTime = a.closesAt?.getTime() ?? Number.MAX_SAFE_INTEGER;
    const bTime = b.closesAt?.getTime() ?? Number.MAX_SAFE_INTEGER;
    return aTime - bTime;
  });
}

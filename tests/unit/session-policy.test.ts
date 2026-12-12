import { describe, expect, it } from 'vitest';
import { getSessionPolicy } from '@/modules/identity/session';

describe('session policy', () => {
  it('defaults to a 7 day idle timeout and 30 day absolute cap', () => {
    const policy = getSessionPolicy({});
    expect(policy.idleTimeoutMs).toBe(7 * 24 * 60 * 60 * 1000);
    expect(policy.absoluteTimeoutMs).toBe(30 * 24 * 60 * 60 * 1000);
    expect(policy.absoluteTimeoutMs).toBeGreaterThanOrEqual(policy.idleTimeoutMs);
  });

  it('honours environment overrides', () => {
    const policy = getSessionPolicy({
      SESSION_IDLE_TIMEOUT_MINUTES: '60',
      SESSION_ABSOLUTE_TIMEOUT_HOURS: '8',
    });
    expect(policy.idleTimeoutMs).toBe(60 * 60 * 1000);
    expect(policy.absoluteTimeoutMs).toBe(8 * 60 * 60 * 1000);
  });

  it('never lets the absolute cap fall below the idle timeout', () => {
    const policy = getSessionPolicy({
      SESSION_IDLE_TIMEOUT_MINUTES: '120',
      SESSION_ABSOLUTE_TIMEOUT_HOURS: '1',
    });
    expect(policy.absoluteTimeoutMs).toBeGreaterThanOrEqual(policy.idleTimeoutMs);
  });

  it('ignores invalid values', () => {
    const policy = getSessionPolicy({
      SESSION_IDLE_TIMEOUT_MINUTES: 'not-a-number',
      SESSION_ABSOLUTE_TIMEOUT_HOURS: '-5',
    });
    expect(policy.idleTimeoutMs).toBe(7 * 24 * 60 * 60 * 1000);
    expect(policy.absoluteTimeoutMs).toBe(30 * 24 * 60 * 60 * 1000);
  });
});

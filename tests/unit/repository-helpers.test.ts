import { describe, expect, it } from 'vitest';
import { escapeLikePattern } from '@/modules/opportunities/repository';
import { APPLICANT_TYPE_LABELS, FUNDING_TYPE_LABELS } from '@/modules/opportunities/labels';
import { applicantType, fundingType } from '@/server/db/schema/enums';

describe('escapeLikePattern', () => {
  it('escapes SQL LIKE wildcards', () => {
    expect(escapeLikePattern('100%_grant\\')).toBe('100\\%\\_grant\\\\');
  });

  it('leaves ordinary text untouched', () => {
    expect(escapeLikePattern('solar grant')).toBe('solar grant');
  });
});

describe('label coverage', () => {
  it('labels every funding type', () => {
    for (const type of fundingType.enumValues) {
      expect(FUNDING_TYPE_LABELS[type]?.length).toBeGreaterThan(0);
    }
  });

  it('labels every applicant type', () => {
    for (const type of applicantType.enumValues) {
      expect(APPLICANT_TYPE_LABELS[type]?.length).toBeGreaterThan(0);
    }
  });
});

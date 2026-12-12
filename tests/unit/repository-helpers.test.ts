import { describe, expect, it } from 'vitest';
import { escapeLikePattern } from '@/modules/opportunities/repository';
import { buildTsQuery, containsPattern } from '@/lib/sql-text';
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

describe('buildTsQuery', () => {
  it('turns words into prefix terms joined with AND', () => {
    expect(buildTsQuery('solar grant')).toBe('solar:* & grant:*');
  });

  it('lowercases and strips accents', () => {
    expect(buildTsQuery('Café Énergie')).toBe('cafe:* & energie:*');
  });

  it('removes every tsquery operator from user input', () => {
    expect(buildTsQuery('!solar & (grant|loan)')).toBe('solar:* & grant:* & loan:*');
    expect(buildTsQuery("'; drop table opportunities; --")).toBe(
      'drop:* & table:* & opportunities:*',
    );
  });

  it('keeps digits so programme names stay searchable', () => {
    expect(buildTsQuery('SDG 4')).toBe('sdg:* & 4:*');
  });

  it('returns null when nothing searchable remains', () => {
    expect(buildTsQuery('')).toBeNull();
    expect(buildTsQuery('   ')).toBeNull();
    expect(buildTsQuery('%%%')).toBeNull();
    expect(buildTsQuery('&&&')).toBeNull();
  });

  it('bounds the number of terms and their length', () => {
    const many = Array.from({ length: 20 }, (_, index) => `term${index}`).join(' ');
    expect(buildTsQuery(many)?.split(' & ')).toHaveLength(8);
    expect(buildTsQuery('a'.repeat(100))).toBe(`${'a'.repeat(32)}:*`);
  });
});

describe('containsPattern', () => {
  it('wraps a term and escapes wildcards', () => {
    expect(containsPattern('50%_off')).toBe('%50\\%\\_off%');
  });
});

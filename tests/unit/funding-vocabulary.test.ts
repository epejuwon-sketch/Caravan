import { describe, expect, it } from 'vitest';
import { formatAmountRange } from '@/lib/money';
import {
  APPLICANT_TYPE_LABELS,
  DATA_CONFIDENCE_LABELS,
  ELIGIBILITY_KIND_LABELS,
  FUNDING_CERTAINTY_LABELS,
  FUNDING_MODEL_LABELS,
  FUNDING_TYPE_DESCRIPTIONS,
  FUNDING_TYPE_LABELS,
  GEOGRAPHIC_SCOPE_LABELS,
  PUBLICATION_STATUS_LABELS,
  SELECTABLE_FUNDING_TYPES,
  VERIFICATION_STATUS_LABELS,
  fundingTypeLabel,
  publicationStatusLabel,
} from '@/modules/opportunities/labels';
import {
  applicantType,
  dataConfidence,
  eligibilityKind,
  fundingCertainty,
  fundingModel,
  fundingType,
  geographicScope,
  publicationStatus,
  verificationStatus,
} from '@/server/db/schema/enums';

describe('funding vocabulary coverage', () => {
  const cases = [
    ['funding type', fundingType.enumValues, FUNDING_TYPE_LABELS],
    ['applicant type', applicantType.enumValues, APPLICANT_TYPE_LABELS],
    ['funding model', fundingModel.enumValues, FUNDING_MODEL_LABELS],
    ['funding certainty', fundingCertainty.enumValues, FUNDING_CERTAINTY_LABELS],
    ['data confidence', dataConfidence.enumValues, DATA_CONFIDENCE_LABELS],
    ['geographic scope', geographicScope.enumValues, GEOGRAPHIC_SCOPE_LABELS],
    ['verification status', verificationStatus.enumValues, VERIFICATION_STATUS_LABELS],
    ['publication status', publicationStatus.enumValues, PUBLICATION_STATUS_LABELS],
    ['eligibility kind', eligibilityKind.enumValues, ELIGIBILITY_KIND_LABELS],
  ] as const;

  it.each(cases)('labels every %s value', (_name, values, labels) => {
    for (const value of values) {
      expect(labels[value as keyof typeof labels]).toBeTruthy();
    }
    expect(Object.keys(labels)).toHaveLength(values.length);
  });

  it('describes every funding type', () => {
    for (const value of fundingType.enumValues) {
      expect(FUNDING_TYPE_DESCRIPTIONS[value]).toBeTruthy();
    }
  });

  it('offers every specific funding type but not the legacy general procurement code', () => {
    expect(SELECTABLE_FUNDING_TYPES).not.toContain('procurement');
    expect(SELECTABLE_FUNDING_TYPES).toContain('government_procurement');
    expect(SELECTABLE_FUNDING_TYPES).toContain('corporate_procurement');
    expect(SELECTABLE_FUNDING_TYPES).toContain('grant');
    expect(SELECTABLE_FUNDING_TYPES).toHaveLength(fundingType.enumValues.length - 1);
    expect(new Set(SELECTABLE_FUNDING_TYPES).size).toBe(SELECTABLE_FUNDING_TYPES.length);
  });

  it('falls back to a readable label for unknown values', () => {
    expect(fundingTypeLabel('grant')).toBe(FUNDING_TYPE_LABELS.grant);
    expect(publicationStatusLabel('in_review')).toBe('In review');
  });
});

describe('amount formatting with a fixed award', () => {
  it('formats a single confirmed amount', () => {
    expect(
      formatAmountRange({
        amountMin: null,
        amountMax: null,
        amountFixed: '1500000.00',
        currencyCode: 'NGN',
        isEstimate: false,
      }),
    ).toContain('1,500,000');
  });

  it('marks indicative amounts', () => {
    const formatted = formatAmountRange({
      amountMin: null,
      amountMax: null,
      amountFixed: '1500000.00',
      currencyCode: 'NGN',
      isEstimate: true,
    });
    expect(formatted).toContain('(indicative)');
  });

  it('returns null when nothing is published', () => {
    expect(
      formatAmountRange({
        amountMin: null,
        amountMax: null,
        amountFixed: null,
        currencyCode: 'NGN',
        isEstimate: false,
      }),
    ).toBeNull();
  });

  it('formats amounts in currencies other than the naira', () => {
    expect(
      formatAmountRange({
        amountMin: '10000',
        amountMax: '50000',
        currencyCode: 'USD',
        isEstimate: false,
      }),
    ).toContain('$');
  });
});

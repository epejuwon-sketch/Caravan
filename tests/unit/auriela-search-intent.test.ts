import { describe, expect, it } from 'vitest';
import {
  deriveAmountBounds,
  deriveBusinessStage,
  deriveDeadlineWindow,
  deriveSectors,
  deriveSearchIntent,
  hasSearchSignal,
  type SectorOption,
} from '@/modules/auriela/search-intent';

const COUNTRIES = [
  { code: 'NG', name: 'Nigeria' },
  { code: 'KE', name: 'Kenya' },
  { code: 'GH', name: 'Ghana' },
  { code: 'GB', name: 'United Kingdom' },
  { code: 'US', name: 'United States' },
];

const SECTORS: SectorOption[] = [
  { slug: 'agriculture-food-security', name: 'Agriculture and food security' },
  { slug: 'health', name: 'Health' },
  { slug: 'education', name: 'Education' },
  { slug: 'climate-environment', name: 'Climate and environment' },
  { slug: 'technology-innovation', name: 'Technology and innovation' },
  { slug: 'agritech-and-food-systems', name: 'Agritech and food systems' },
  { slug: 'small-business-growth', name: 'Small business growth' },
];

function intent(question: string) {
  return deriveSearchIntent(question, COUNTRIES, SECTORS);
}

describe('AURIELA search intent', () => {
  it('reads a funding type, an applicant type and a country', () => {
    const result = intent('grants for SMEs in Nigeria');

    expect(result.fundingTypes).toContain('grant');
    expect(result.applicantTypes).toContain('sme');
    expect(result.countryCodes).toEqual(['NG']);
    expect(result.clarification).toBeNull();
  });

  it('reads a loan question for a different country', () => {
    const result = intent('loans for women-led businesses in Ghana');

    expect(result.fundingTypes).toContain('loan');
    expect(result.countryCodes).toEqual(['GH']);
  });

  it('reads a scholarship question and a country alias', () => {
    const result = intent('scholarships for postgraduate study in the UK');

    expect(result.fundingTypes).toContain('scholarship');
    expect(result.countryCodes).toEqual(['GB']);
  });

  it('does not treat the word "us" as the United States', () => {
    const result = intent('help us find a grant');

    expect(result.countryCodes).toEqual([]);
  });

  it('asks for one detail when the question carries no search signal', () => {
    const result = intent('I need funding');

    expect(result.clarification).toContain('country');
    expect(hasSearchSignal(result)).toBe(false);
  });

  it('asks for one detail when the question is only a greeting', () => {
    const result = intent('hello');

    expect(result.clarification).toContain('Tell me what you are looking for');
  });

  it('does not ask for a detail when a sector alone identifies the search', () => {
    const result = intent('healthcare grants');

    expect(result.clarification).toBeNull();
    expect(result.sectorSlugs).toContain('health');
  });

  it('is deterministic for the same question', () => {
    const question = 'early-stage agritech startups in Nigeria looking for seed funding';

    expect(intent(question)).toEqual(intent(question));
  });

  it('never invents a filter the question did not state', () => {
    const result = intent('grants for SMEs');

    expect(result.countryCodes).toEqual([]);
    expect(result.closesWithinDays).toBeNull();
    expect(result.amountFloor).toBeNull();
    expect(result.amountCeiling).toBeNull();
    expect(result.businessStage).toBeNull();
  });
});

describe('AURIELA deadline intent', () => {
  it('reads a window stated in days', () => {
    expect(deriveDeadlineWindow('grants closing in the next 60 days')).toBe(60);
  });

  it('converts weeks and months', () => {
    expect(deriveDeadlineWindow('scholarships within 2 weeks')).toBe(14);
    expect(deriveDeadlineWindow('loans in 3 months')).toBe(90);
  });

  it('caps a window so a typo cannot scan a decade', () => {
    expect(deriveDeadlineWindow('grants in 5000 days')).toBe(365);
  });

  it('reads a named window', () => {
    expect(deriveDeadlineWindow('grants closing this quarter')).toBe(90);
  });

  it('returns nothing when no window is stated', () => {
    expect(deriveDeadlineWindow('grants for SMEs in Nigeria')).toBeNull();
  });
});

describe('AURIELA amount intent', () => {
  it('reads a stated minimum with a currency', () => {
    const { floor } = deriveAmountBounds('grants of at least ₦5m for SMEs');

    expect(floor).toEqual({ amount: '5000000.00', currencyCode: 'NGN' });
  });

  it('reads a stated maximum written in words', () => {
    const { ceiling } = deriveAmountBounds('loans under 250,000 dollars');

    expect(ceiling).toEqual({ amount: '250000.00', currencyCode: 'USD' });
  });

  it('does not turn a bare amount into a filter', () => {
    const { floor, ceiling } = deriveAmountBounds('₦5m grants for SMEs');

    expect(floor).toBeNull();
    expect(ceiling).toBeNull();
  });

  it('drops a bound with no currency, because currencies cannot be compared', () => {
    const { floor } = deriveAmountBounds('grants of at least 5000');

    expect(floor).toBeNull();
  });
});

describe('AURIELA sector and stage intent', () => {
  it('maps vocabulary to the catalogue sector it names', () => {
    expect(deriveSectors('healthcare grants for hospitals', SECTORS)).toContain('health');
    expect(deriveSectors('farming equipment support', SECTORS)).toContain(
      'agriculture-food-security',
    );
  });

  it('does not match a sector on a stopword alone', () => {
    expect(deriveSectors('support for growth', SECTORS)).toEqual([]);
  });

  it('reads a business stage as a preference', () => {
    expect(deriveBusinessStage('early-stage startups')).toBe('early_growth');
    expect(deriveBusinessStage('an established company')).toBe('established');
    expect(deriveBusinessStage('a grant')).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { deriveRetrievalIntent } from '@/modules/auriela/retrieval';

const COUNTRIES = [
  { code: 'NG', name: 'Nigeria' },
  { code: 'KE', name: 'Kenya' },
  { code: 'GH', name: 'Ghana' },
  { code: 'GB', name: 'United Kingdom' },
  { code: 'US', name: 'United States' },
];

describe('deriveRetrievalIntent', () => {
  it('detects a country by name', () => {
    const intent = deriveRetrievalIntent('Which grants are open in Nigeria?', COUNTRIES);
    expect(intent.countryCodes).toEqual(['NG']);
    expect(intent.fundingTypes).toEqual(['grant']);
  });

  it('detects a demonym', () => {
    expect(deriveRetrievalIntent('Nigerian agritech funding', COUNTRIES).countryCodes).toEqual([
      'NG',
    ]);
  });

  it('does not read "us" in ordinary text as the United States', () => {
    expect(deriveRetrievalIntent('help us find a grant', COUNTRIES).countryCodes).toEqual([]);
  });

  it('detects several funding types from one question', () => {
    const intent = deriveRetrievalIntent('Are there grants or loans for SMEs?', COUNTRIES);
    expect(intent.fundingTypes).toEqual(expect.arrayContaining(['grant', 'loan']));
  });

  it('maps applicant vocabulary to catalogue values', () => {
    const intent = deriveRetrievalIntent('Funding for NGOs, universities and hospitals', COUNTRIES);
    expect(intent.applicantTypes).toEqual(
      expect.arrayContaining(['ngo', 'nonprofit', 'university', 'hospital']),
    );
  });

  it('drops stopwords and question words from the search terms', () => {
    const intent = deriveRetrievalIntent(
      'What grants are available for solar irrigation?',
      COUNTRIES,
    );
    expect(intent.terms).toContain('solar');
    expect(intent.terms).toContain('irrigation');
    expect(intent.terms).not.toContain('what');
    expect(intent.terms).not.toContain('grants');
  });

  it('returns no filters for an unrelated question', () => {
    const intent = deriveRetrievalIntent('hello there', COUNTRIES);
    expect(intent).toEqual({
      terms: ['hello'],
      countryCodes: [],
      fundingTypes: [],
      applicantTypes: [],
    });
  });
});

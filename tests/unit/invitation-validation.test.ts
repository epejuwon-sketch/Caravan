import { describe, expect, it } from 'vitest';
import {
  invitationInputSchema,
  organisationInputSchema,
  slugifyOrganisationName,
} from '@/modules/organisations/validation';

describe('organisation input', () => {
  it('normalises country codes and trims values', () => {
    const parsed = organisationInputSchema.parse({
      name: '  Acme Ventures  ',
      type: 'startup',
      countryCode: 'ng',
      description: '  ',
      websiteUrl: '',
    });
    expect(parsed.name).toBe('Acme Ventures');
    expect(parsed.countryCode).toBe('NG');
    expect(parsed.description).toBeUndefined();
    expect(parsed.websiteUrl).toBeUndefined();
  });

  it('rejects unknown types, short names and non-http websites', () => {
    expect(
      organisationInputSchema.safeParse({ name: 'A', type: 'startup', countryCode: 'NG' }).success,
    ).toBe(false);
    expect(
      organisationInputSchema.safeParse({ name: 'Acme', type: 'spaceship', countryCode: 'NG' })
        .success,
    ).toBe(false);
    expect(
      organisationInputSchema.safeParse({
        name: 'Acme',
        type: 'sme',
        countryCode: 'NG',
        websiteUrl: 'javascript:alert(1)',
      }).success,
    ).toBe(false);
  });
});

describe('slug generation', () => {
  it('creates readable slugs', () => {
    expect(slugifyOrganisationName('Acme Ventures Ltd.')).toBe('acme-ventures-ltd');
    expect(slugifyOrganisationName('  Ìlú  &  Co  ')).toBe('ilu-co');
  });

  it('always returns a usable slug', () => {
    expect(slugifyOrganisationName('!!!')).toMatch(/^organisation-[a-z0-9]+$/);
    expect(slugifyOrganisationName('a'.repeat(200)).length).toBeLessThanOrEqual(80);
  });
});

describe('invitation input', () => {
  it('lowercases the email and accepts the three grantable roles', () => {
    const parsed = invitationInputSchema.parse({
      email: '  Person@Example.COM ',
      role: 'reviewer',
    });
    expect(parsed.email).toBe('person@example.com');
    expect(parsed.role).toBe('reviewer');
  });

  it('refuses to grant owner through an invitation', () => {
    expect(invitationInputSchema.safeParse({ email: 'a@b.co', role: 'owner' }).success).toBe(false);
  });

  it('rejects malformed addresses', () => {
    expect(invitationInputSchema.safeParse({ email: 'not-an-email', role: 'member' }).success).toBe(
      false,
    );
  });
});

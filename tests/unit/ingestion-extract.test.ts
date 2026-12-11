import { describe, expect, it } from 'vitest';
import { extractRecords, MAX_RECORDS_PER_RUN } from '@/modules/ingestion/extract';
import { fingerprintFor } from '@/modules/ingestion/duplicates';

const BASE = 'https://grants.gov.ng/funding/2027';

describe('JSON feed extraction', () => {
  it('reads the documented item shape', () => {
    const body = JSON.stringify({
      items: [
        {
          title: 'SME Growth Grant 2027',
          url: '/funding/sme-growth-2027',
          summary: 'Matching grant for registered SMEs.',
          amount: 'NGN 5,000,000',
          deadline: '2027-03-31',
          id: 'sme-2027',
        },
      ],
    });

    const result = extractRecords('json_feed', body, BASE);

    expect(result.records).toHaveLength(1);
    const [record] = result.records;
    expect(record?.title).toBe('SME Growth Grant 2027');
    expect(record?.sourceUrl).toBe('https://grants.gov.ng/funding/sme-growth-2027');
    expect(record?.amountText).toBe('NGN 5,000,000');
    expect(record?.deadlineText).toBe('2027-03-31');
    expect(record?.externalId).toBe('sme-2027');
  });

  it('accepts a bare array of items', () => {
    const body = JSON.stringify([
      { title: 'One', url: 'https://grants.gov.ng/one' },
      { title: 'Two', url: 'https://grants.gov.ng/two' },
    ]);

    expect(extractRecords('json_feed', body, BASE).records).toHaveLength(2);
  });

  it('drops items without a title or a link', () => {
    const body = JSON.stringify({
      items: [
        { title: 'No link' },
        { url: 'https://grants.gov.ng/no-title' },
        { title: 'Usable', url: 'https://grants.gov.ng/usable' },
      ],
    });

    const result = extractRecords('json_feed', body, BASE);

    expect(result.records.map((record) => record.title)).toEqual(['Usable']);
    expect(result.skipped).toHaveLength(2);
  });

  it('refuses links that are not http or https', () => {
    const body = JSON.stringify({
      items: [{ title: 'Script link', url: 'javascript:alert(1)' }],
    });

    const result = extractRecords('json_feed', body, BASE);

    expect(result.records).toHaveLength(0);
    expect(result.skipped).toHaveLength(1);
  });

  it('reports invalid JSON as a failure rather than guessing', () => {
    const result = extractRecords('json_feed', '{ not json', BASE);

    expect(result.records).toHaveLength(0);
    expect(result.skipped[0]?.reason).toMatch(/valid JSON/i);
  });

  it('reports a JSON document with no recognisable list', () => {
    const result = extractRecords('json_feed', JSON.stringify({ hello: 'world' }), BASE);

    expect(result.records).toHaveLength(0);
    expect(result.skipped[0]?.reason).toMatch(/no recognised record list/i);
  });
});

describe('RSS extraction', () => {
  it('reads titles and links from items', () => {
    const body = `<?xml version="1.0"?>
      <rss version="2.0"><channel>
        <title>Funding calls</title>
        <item>
          <title>Research grant 2027</title>
          <link>https://grants.gov.ng/research-2027</link>
          <description>A grant for research institutions.</description>
          <pubDate>Tue, 05 Jan 2027 09:00:00 GMT</pubDate>
        </item>
        <item><title>No link here</title></item>
      </channel></rss>`;

    const result = extractRecords('rss_feed', body, BASE);

    expect(result.records).toHaveLength(1);
    expect(result.records[0]?.title).toBe('Research grant 2027');
    expect(result.skipped).toHaveLength(1);
  });

  it('decodes character entities in titles', () => {
    const body = `<rss><channel><item>
      <title>Women &amp; Youth Fund</title>
      <link>https://grants.gov.ng/women-youth</link>
    </item></channel></rss>`;

    expect(extractRecords('rss_feed', body, BASE).records[0]?.title).toBe('Women & Youth Fund');
  });

  it('reports a feed with no items', () => {
    const result = extractRecords('rss_feed', '<rss><channel></channel></rss>', BASE);

    expect(result.records).toHaveLength(0);
    expect(result.skipped[0]?.reason).toMatch(/no feed items/i);
  });
});

describe('HTML page extraction', () => {
  it('follows same-site links whose text looks like a funding call', () => {
    const body = `<html><body>
      <a href="/grants/agriculture-2027">Agriculture Grant 2027</a>
      <a href="/about">About the ministry</a>
      <a href="https://elsewhere.example/apply">Apply for the diaspora fund</a>
    </body></html>`;

    const result = extractRecords('http_page', body, BASE);

    expect(result.records.map((record) => record.title)).toEqual(['Agriculture Grant 2027']);
    expect(result.records[0]?.sourceUrl).toBe('https://grants.gov.ng/grants/agriculture-2027');
  });

  it('never yields more than the record cap', () => {
    const links = Array.from(
      { length: 60 },
      (_, index) => `<a href="/grant-${index}">Grant opportunity ${index}</a>`,
    ).join('');

    const result = extractRecords('http_page', `<html><body>${links}</body></html>`, BASE);

    expect(result.records.length).toBeLessThanOrEqual(MAX_RECORDS_PER_RUN);
  });

  it('ignores mailto and fragment links', () => {
    const body = `<html><body>
      <a href="mailto:grants@example.org">Email the grant team</a>
      <a href="#grant-list">Grant list</a>
    </body></html>`;

    expect(extractRecords('http_page', body, BASE).records).toHaveLength(0);
  });
});

describe('fingerprintFor', () => {
  it('is stable across tracking parameters', () => {
    const first = fingerprintFor({
      title: 'SME Grant',
      sourceUrl: 'https://grants.gov.ng/a?utm_source=x',
    });
    const second = fingerprintFor({ title: 'SME Grant', sourceUrl: 'https://grants.gov.ng/a/' });

    expect(first).toBe(second);
  });

  it('changes when the title changes', () => {
    expect(fingerprintFor({ title: 'One', sourceUrl: 'https://grants.gov.ng/a' })).not.toBe(
      fingerprintFor({ title: 'Two', sourceUrl: 'https://grants.gov.ng/a' }),
    );
  });

  it('prefers an explicit external identifier', () => {
    const byId = fingerprintFor({ title: 'A', sourceUrl: 'https://x.test/1', externalId: 'ref-1' });
    const otherUrl = fingerprintFor({
      title: 'A',
      sourceUrl: 'https://x.test/2',
      externalId: 'ref-1',
    });

    expect(byId).toBe(otherUrl);
  });
});

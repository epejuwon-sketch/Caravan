import type { DataConfidence, FundingType } from '@/server/db/schema/enums';
import { canonicaliseUrl } from './url-safety';

/**
 * Extraction from a retrieved document into review candidates.
 *
 * The extractor is deliberately conservative: it reads only fields the source
 * actually states. Structured feeds (JSON, RSS) carry named fields, so their
 * values are copied. An HTML page carries prose, so only titles and links are
 * taken; amounts, deadlines and eligibility are left missing for a human rather
 * than guessed from sentences.
 */

export const MAX_RECORDS_PER_RUN = 50;

export type ExtractedRecord = {
  title: string;
  sourceUrl: string;
  externalId?: string;
  providerName?: string;
  fundingType?: FundingType;
  currencyCode?: string;
  amountText?: string;
  deadlineText?: string;
  extracted: Record<string, unknown>;
  missingFields: string[];
  confidence: DataConfidence;
};

export type ExtractionResult = {
  records: ExtractedRecord[];
  /** Records the document contained but that were unusable, with a short reason. */
  skipped: { reason: string; title?: string }[];
  truncated: boolean;
};

const HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  rsquo: '’',
  lsquo: '‘',
  ldquo: '“',
  rdquo: '”',
  hellip: '…',
};

export function decodeHtmlEntities(value: string): string {
  return value.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return HTML_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

/** Removes scripts, styles and tags so text can be read without a DOM parser. */
export function htmlToText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

const FUNDING_KEYWORDS: readonly [RegExp, FundingType][] = [
  [/\bscholarship\b/i, 'scholarship'],
  [/\bfellowship\b/i, 'fellowship'],
  [/\baccelerator\b|\bincubator\b/i, 'accelerator'],
  [/\bprize\b|\bcompetition\b|\baward\b/i, 'prize'],
  [/\bprocurement\b|\btender\b/i, 'procurement'],
  [/\bloan\b|\bcredit facility\b|\bworking capital\b/i, 'loan'],
  [/\bequity\b|\bventure\b/i, 'equity'],
  [/\bresearch\b/i, 'research'],
  [/\bguarantee\b/i, 'guarantee'],
  [/\bsubsid/i, 'subsidy'],
  [/\btechnical assistance\b|\bcapacity building\b/i, 'technical_assistance'],
  [/\bgrant\b|\bfund\b|\bfunding\b|\bfinancing\b/i, 'grant'],
];

/** A keyword hint only. The reviewer confirms the type; this never publishes. */
export function guessFundingType(text: string): FundingType | undefined {
  for (const [pattern, type] of FUNDING_KEYWORDS) {
    if (pattern.test(text)) return type;
  }
  return undefined;
}

const MISSING_ORDER = ['providerName', 'fundingType', 'currencyCode', 'amountText', 'deadlineText'];

function missingFieldsFor(record: {
  providerName?: string;
  fundingType?: FundingType;
  currencyCode?: string;
  amountText?: string;
  deadlineText?: string;
}): string[] {
  return MISSING_ORDER.filter((field) => {
    const value = record[field as keyof typeof record];
    return value === undefined || value === '';
  });
}

function confidenceFor(record: {
  providerName?: string;
  amountText?: string;
  deadlineText?: string;
}): DataConfidence {
  const stated = [record.providerName, record.amountText, record.deadlineText].filter(
    Boolean,
  ).length;
  if (stated >= 3) return 'high';
  if (stated >= 1) return 'medium';
  return 'low';
}

/** Resolves a possibly relative link and refuses anything that is not http(s). */
export function resolveRecordUrl(raw: string, baseUrl: string): string | null {
  try {
    const resolved = new URL(raw.trim(), baseUrl);
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return null;
    resolved.hash = '';
    return resolved.toString();
  } catch {
    return null;
  }
}

function cleanTitle(value: string): string {
  return decodeHtmlEntities(value).replace(/\s+/g, ' ').trim();
}

function usableTitle(value: string | undefined): string | null {
  if (!value) return null;
  const title = cleanTitle(value);
  return title.length >= 3 && title.length <= 300 ? title : null;
}

function pickString(source: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
    if (typeof value === 'number') return String(value);
  }
  return undefined;
}

const ITEM_CONTAINER_KEYS = ['items', 'results', 'data', 'opportunities', 'grants', 'records'];

/** Extracts records from a documented JSON feed or API response. */
export function extractFromJson(body: string, baseUrl: string): ExtractionResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return {
      records: [],
      skipped: [{ reason: 'The response was not valid JSON.' }],
      truncated: false,
    };
  }

  let items: unknown[] = [];
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const container = parsed as Record<string, unknown>;
    for (const key of ITEM_CONTAINER_KEYS) {
      if (Array.isArray(container[key])) {
        items = container[key] as unknown[];
        break;
      }
    }
  }

  if (items.length === 0) {
    return {
      records: [],
      skipped: [{ reason: 'No recognised record list was found in the JSON response.' }],
      truncated: false,
    };
  }

  const records: ExtractedRecord[] = [];
  const skipped: { reason: string; title?: string }[] = [];
  const truncated = items.length > MAX_RECORDS_PER_RUN;

  for (const item of items.slice(0, MAX_RECORDS_PER_RUN)) {
    if (!item || typeof item !== 'object') {
      skipped.push({ reason: 'The item was not an object.' });
      continue;
    }
    const entry = item as Record<string, unknown>;
    const title = usableTitle(pickString(entry, ['title', 'name', 'programme', 'program']));
    const rawUrl = pickString(entry, ['url', 'link', 'officialUrl', 'official_url', 'applyUrl']);
    const sourceUrl = rawUrl ? resolveRecordUrl(rawUrl, baseUrl) : null;

    if (!title) {
      skipped.push({ reason: 'The item had no usable title.' });
      continue;
    }
    if (!sourceUrl) {
      skipped.push({ reason: 'The item had no usable link.', title });
      continue;
    }

    const providerName = pickString(entry, ['provider', 'funder', 'organisation', 'organization']);
    const currencyCode = pickString(entry, ['currency', 'currencyCode', 'currency_code'])?.slice(
      0,
      3,
    );
    const amountText = pickString(entry, ['amount', 'award', 'amountText', 'amount_text']);
    const deadlineText = pickString(entry, ['deadline', 'closesAt', 'closes_at', 'closingDate']);
    const fundingType =
      (pickString(entry, ['fundingType', 'funding_type', 'type']) as FundingType | undefined) ??
      guessFundingType(title);

    const record = { providerName, fundingType, currencyCode, amountText, deadlineText };

    records.push({
      title,
      sourceUrl,
      externalId: pickString(entry, ['id', 'externalId', 'external_id', 'slug']),
      providerName,
      fundingType,
      currencyCode:
        currencyCode && /^[A-Za-z]{3}$/.test(currencyCode) ? currencyCode.toUpperCase() : undefined,
      amountText,
      deadlineText,
      extracted: entry,
      missingFields: missingFieldsFor(record),
      confidence: confidenceFor(record),
    });
  }

  return { records, skipped, truncated };
}

function tagContent(xml: string, tag: string): string | undefined {
  const match = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i').exec(xml);
  if (!match) return undefined;
  return match[1]?.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim();
}

/** Extracts records from an RSS 2.0 or Atom feed without an XML dependency. */
export function extractFromRss(body: string, baseUrl: string): ExtractionResult {
  const blocks = [
    ...body.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi),
    ...body.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi),
  ];

  if (blocks.length === 0) {
    return { records: [], skipped: [{ reason: 'No feed items were found.' }], truncated: false };
  }

  const records: ExtractedRecord[] = [];
  const skipped: { reason: string; title?: string }[] = [];
  const truncated = blocks.length > MAX_RECORDS_PER_RUN;

  for (const block of blocks.slice(0, MAX_RECORDS_PER_RUN)) {
    const xml = block[1] ?? '';
    const title = usableTitle(tagContent(xml, 'title'));
    const atomLink = /<link\b[^>]*href=["']([^"']+)["']/i.exec(xml)?.[1];
    const rawUrl = tagContent(xml, 'link') ?? atomLink;
    const sourceUrl = rawUrl ? resolveRecordUrl(decodeHtmlEntities(rawUrl), baseUrl) : null;

    if (!title) {
      skipped.push({ reason: 'The feed item had no usable title.' });
      continue;
    }
    if (!sourceUrl) {
      skipped.push({ reason: 'The feed item had no usable link.', title });
      continue;
    }

    const description = tagContent(xml, 'description') ?? tagContent(xml, 'summary');
    const record = {
      providerName: undefined,
      fundingType: guessFundingType(title),
      currencyCode: undefined,
      amountText: undefined,
      deadlineText: tagContent(xml, 'pubDate') ?? tagContent(xml, 'updated'),
    };

    records.push({
      title,
      sourceUrl,
      externalId: tagContent(xml, 'guid') ?? tagContent(xml, 'id'),
      fundingType: record.fundingType,
      deadlineText: record.deadlineText,
      extracted: {
        title,
        link: sourceUrl,
        description: description ? htmlToText(description).slice(0, 2000) : undefined,
        published: record.deadlineText,
      },
      missingFields: missingFieldsFor(record),
      confidence: confidenceFor(record),
    });
  }

  return { records, skipped, truncated };
}

const LINK_PATTERN = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
const FUNDING_LINK_TEXT =
  /grant|fund|funding|loan|scholarship|fellowship|prize|award|accelerator|incubator|tender|procurement|subsid|guarantee|competition|financ/i;

/**
 * HTML discovery is intentionally shallow. It returns programme-looking links
 * on the same site as leads; every other field is left empty for a reviewer,
 * because reading numbers and dates out of prose would be a guess.
 */
export function extractFromHtml(body: string, baseUrl: string): ExtractionResult {
  const base = new URL(baseUrl);
  const seen = new Set<string>();
  const records: ExtractedRecord[] = [];
  const skipped: { reason: string; title?: string }[] = [];
  let matched = 0;

  for (const match of body.matchAll(LINK_PATTERN)) {
    const href = match[1];
    const label = match[2];
    if (!href || !label) continue;

    const title = usableTitle(htmlToText(label));
    if (!title || !FUNDING_LINK_TEXT.test(title)) continue;

    const sourceUrl = resolveRecordUrl(decodeHtmlEntities(href), baseUrl);
    if (!sourceUrl) continue;

    const target = new URL(sourceUrl);
    if (target.host !== base.host) continue;

    const canonical = canonicaliseUrl(sourceUrl);
    // A fragment link points back at this page; it is not a separate opportunity.
    if (canonical === canonicaliseUrl(baseUrl)) continue;
    if (seen.has(canonical)) continue;
    seen.add(canonical);
    matched += 1;

    if (records.length >= MAX_RECORDS_PER_RUN) continue;

    records.push({
      title,
      sourceUrl,
      extracted: { title, link: sourceUrl },
      missingFields: [...MISSING_ORDER],
      confidence: 'low',
    });
  }

  if (matched === 0) {
    skipped.push({ reason: 'No funding links were found on the page.' });
  }

  return { records, skipped, truncated: matched > MAX_RECORDS_PER_RUN };
}

export type ExtractionMethod = 'http_page' | 'json_feed' | 'rss_feed' | 'official_api' | 'manual';

/** Dispatches to the extractor the source's access method declares. */
export function extractRecords(
  method: ExtractionMethod,
  body: string,
  baseUrl: string,
): ExtractionResult {
  switch (method) {
    case 'json_feed':
    case 'official_api':
      return extractFromJson(body, baseUrl);
    case 'rss_feed':
      return extractFromRss(body, baseUrl);
    case 'http_page':
      return extractFromHtml(body, baseUrl);
    case 'manual':
      return { records: [], skipped: [], truncated: false };
  }
}

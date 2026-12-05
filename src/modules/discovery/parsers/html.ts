import { decodeEntities } from "./xml";
import { resolveUrl } from "../normalisation/url";

/**
 * Deterministic HTML reading: title, meta tags, headings, links, `<time>`
 * values and visible text. No script is executed, no remote resource is loaded
 * and no tag is rendered. Script, style, template and iframe bodies are removed
 * before any text is extracted, so a page cannot smuggle instructions into a
 * field by hiding them in markup.
 */

export interface HtmlLink {
  readonly href: string;
  readonly text: string;
}

export interface HtmlDocument {
  readonly title: string | null;
  /** Text of the first `<h1>`, without a leading caption element. */
  readonly primaryHeading: string | null;
  readonly meta: Readonly<Record<string, string>>;
  readonly headings: readonly string[];
  readonly links: readonly HtmlLink[];
  readonly timeValues: readonly string[];
  readonly text: string;
}

function stripTags(input: string): string {
  return decodeEntities(input.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Removes a leading caption element from a heading.
 *
 * Design systems such as GOV.UK render a heading as
 * `<h1><span class="govuk-caption-l">Funding competition</span> Name</h1>`;
 * the caption describes the page type, not the programme, so it is not part of
 * the title.
 */
function stripCaption(inner: string): string {
  return stripTags(
    inner.replace(
      /<(\w+)\b[^>]*class\s*=\s*(?:"[^"]*\bcaption\b[^"]*"|'[^']*\bcaption\b[^']*')[^>]*>[\s\S]*?<\/\1\s*>/gi,
      " ",
    ),
  );
}

function attribute(tag: string, name: string): string | null {
  const pattern = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const match = pattern.exec(tag);
  return match ? decodeEntities(match[1] ?? match[2] ?? "") : null;
}

export function parseHtml(html: string, baseUrl: string): HtmlDocument {
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, " ");
  const withoutScripts = withoutComments
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, " ")
    .replace(/<noscript\b[\s\S]*?<\/noscript\s*>/gi, " ")
    .replace(/<template\b[\s\S]*?<\/template\s*>/gi, " ")
    .replace(/<svg\b[\s\S]*?<\/svg\s*>/gi, " ")
    .replace(/<iframe\b[\s\S]*?<\/iframe\s*>/gi, " ");

  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title\s*>/i.exec(withoutScripts);
  const title = titleMatch ? stripTags(titleMatch[1] ?? "") : null;

  const meta: Record<string, string> = {};
  for (const match of withoutScripts.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = match[0];
    const key = attribute(tag, "property") ?? attribute(tag, "name");
    const content = attribute(tag, "content");
    if (key && content && !(key in meta)) meta[key.toLowerCase()] = content;
  }

  const h1Match = /<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i.exec(withoutScripts);
  const h1Text = h1Match ? stripCaption(h1Match[1] ?? "") : "";
  const primaryHeading = h1Text.length > 0 ? h1Text : null;

  const headings: string[] = [];
  for (const match of withoutScripts.matchAll(/<h[12]\b[^>]*>([\s\S]*?)<\/h[12]\s*>/gi)) {
    const text = stripTags(match[1] ?? "");
    if (text.length > 0) headings.push(text);
  }

  const links: HtmlLink[] = [];
  for (const match of withoutScripts.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const href = attribute(`<a ${match[1] ?? ""}>`, "href");
    if (!href) continue;
    const absolute = resolveUrl(baseUrl, href);
    if (!absolute) continue;
    links.push({ href: absolute, text: stripTags(match[2] ?? "") });
  }

  const timeValues: string[] = [];
  for (const match of withoutScripts.matchAll(/<time\b([^>]*)>/gi)) {
    const value = attribute(`<time ${match[1] ?? ""}>`, "datetime");
    if (value) timeValues.push(value);
  }

  const text = decodeEntities(
    withoutScripts
      .replace(
        /<\/(p|div|li|tr|section|article|header|footer|h[1-6]|blockquote)\s*>/gi,
        "\n",
      )
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]*>/g, " "),
  )
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();

  return { title, primaryHeading, meta, headings, links, timeValues, text };
}

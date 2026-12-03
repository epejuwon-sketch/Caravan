/**
 * A small, bounded XML reader.
 *
 * It exists because feeds are the highest-value discovery input and a full XML
 * stack is a large dependency surface. It handles elements, attributes, text,
 * CDATA, comments and the five predefined entities, and it refuses documents
 * that are malformed, too deep or too large. It is not a general XML processor:
 * no namespaces, no DTDs, no external entities, which also removes the classic
 * XXE and billion-laughs attack paths.
 */

export interface XmlNode {
  readonly name: string;
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: readonly (XmlNode | string)[];
}

const MAX_DEPTH = 64;
const MAX_NODES = 20_000;

const TOKEN =
  /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>\[]*(?:\[[\s\S]*?\])?\s*>|<\/\s*([A-Za-z_][\w:.-]*)\s*>|<\s*([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;

const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function decodeEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, body: string) => {
    if (body.startsWith("#x") || body.startsWith("#X")) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    if (body.startsWith("#")) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[body.toLowerCase()] ?? whole;
  });
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const pattern = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (const match of raw.matchAll(pattern)) {
    attrs[match[1]!] = decodeEntities(match[2] ?? match[3] ?? "");
  }
  return attrs;
}

export class XmlParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "XmlParseError";
  }
}

/** Parses a document and returns its root element. */
export function parseXml(input: string): XmlNode {
  let nodeCount = 0;
  const stack: { node: XmlNode; children: (XmlNode | string)[] }[] = [];
  let root: XmlNode | null = null;

  const append = (value: XmlNode | string) => {
    const top = stack[stack.length - 1];
    if (!top) {
      if (typeof value === "string") {
        if (value.trim().length === 0) return;
        throw new XmlParseError("Text outside the root element.");
      }
      if (root) throw new XmlParseError("More than one root element.");
      root = value;
      return;
    }
    top.children.push(value);
  };

  for (const match of input.matchAll(TOKEN)) {
    const [whole, cdata, closeName, openName, attrText, selfClosing, text] = match;

    if (cdata !== undefined) {
      append(cdata);
      continue;
    }
    if (closeName) {
      const top = stack.pop();
      if (!top) throw new XmlParseError("Unmatched closing tag.");
      if (top.node.name !== closeName) {
        throw new XmlParseError(
          `Closing tag ${closeName} does not match ${top.node.name}.`,
        );
      }
      append({ name: top.node.name, attrs: top.node.attrs, children: top.children });
      continue;
    }
    if (openName) {
      nodeCount += 1;
      if (nodeCount > MAX_NODES)
        throw new XmlParseError("Document has too many elements.");
      const node: XmlNode = {
        name: openName,
        attrs: parseAttributes(attrText ?? ""),
        children: [],
      };
      if (selfClosing === "/") {
        append(node);
        continue;
      }
      if (stack.length >= MAX_DEPTH)
        throw new XmlParseError("Document is nested too deeply.");
      stack.push({ node, children: [] });
      continue;
    }
    if (text !== undefined) {
      append(decodeEntities(text));
      continue;
    }
    // Comments, processing instructions and doctypes are ignored.
    void whole;
  }

  if (stack.length > 0)
    throw new XmlParseError("Document ended before all elements closed.");
  if (!root) throw new XmlParseError("Document has no root element.");
  return root;
}

export function childNodes(node: XmlNode, name: string): XmlNode[] {
  return node.children.filter(
    (child): child is XmlNode => typeof child !== "string" && child.name === name,
  );
}

export function firstChild(node: XmlNode, name: string): XmlNode | null {
  return childNodes(node, name)[0] ?? null;
}

/** Text content of an element, with nested markup flattened. */
export function textContent(node: XmlNode | string | null | undefined): string {
  if (node === null || node === undefined) return "";
  if (typeof node === "string") return node;
  return node.children.map((child) => textContent(child)).join("");
}

export function childText(node: XmlNode, name: string): string {
  return textContent(firstChild(node, name)).trim();
}

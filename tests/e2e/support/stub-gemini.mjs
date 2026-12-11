/**
 * A local stand-in for the provider's generateContent endpoint.
 *
 * It exists so the browser suite can exercise CARAVAN's real HTTP adapter,
 * citation validation and rendering without calling a third-party service or
 * spending tokens. It answers only from the records CARAVAN sent, exactly as the
 * production adapter requires, and refuses a request with no credential header.
 */
import { createServer } from 'node:http';

const PORT = Number(process.env.STUB_GEMINI_PORT ?? 3999);
const EXPECTED_KEY = process.env.STUB_GEMINI_KEY ?? 'e2e-stub-key';

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

/** Pulls the user turn out of the provider request body. */
function promptText(body) {
  try {
    const parsed = JSON.parse(body);
    return (parsed.contents ?? [])
      .flatMap((content) => content.parts ?? [])
      .map((part) => String(part.text ?? ''))
      .join('\n');
  } catch {
    return body;
  }
}

function recordsFromPrompt(text) {
  const match = /<<<RECORDS\n([\s\S]*?)\nRECORDS>>>/.exec(text);
  if (!match) return [];
  try {
    const parsed = JSON.parse(match[1]);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** The last prompt received, so a spec can prove what the adapter actually sent. */
let lastPrompt = '';

const server = createServer(async (request, response) => {
  if (request.method === 'GET' && request.url === '/last-prompt') {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ prompt: lastPrompt }));
    return;
  }

  if (request.method === 'GET' && request.url === '/health') {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ status: 'ok' }));
    return;
  }

  if (request.method !== 'POST' || !request.url?.includes(':generateContent')) {
    response.writeHead(404, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: 'not found' }));
    return;
  }

  if (request.headers['x-goog-api-key'] !== EXPECTED_KEY) {
    response.writeHead(401, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: 'missing credential' }));
    return;
  }

  const body = await readBody(request);
  lastPrompt = promptText(body);
  const records = recordsFromPrompt(lastPrompt);
  const chosen = records.find((record) => /E2E/i.test(String(record.title ?? ''))) ?? records[0];

  const payload = chosen
    ? {
        answer: `One CARAVAN record matches: ${chosen.title}.`,
        facts: [
          {
            opportunityId: chosen.opportunityId,
            statement: `${chosen.title} is published with a verified record.`,
          },
        ],
        sourceNotes: [],
        suggestions: ['Read the official page before applying.'],
        unknowns: ['The number of awards is not stated in this record.'],
        clarification: null,
      }
    : {
        answer:
          'No published, verified, non-expired CARAVAN record matched this question. Try naming a country, applicant type or funding type.',
        facts: [],
        sourceNotes: [],
        suggestions: [],
        unknowns: ['No matching record was found.'],
        clarification: null,
      };

  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(
    JSON.stringify({
      candidates: [
        { content: { parts: [{ text: JSON.stringify(payload) }] }, finishReason: 'STOP' },
      ],
      usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 60, totalTokenCount: 180 },
      modelVersion: 'stub-gemini-1',
    }),
  );
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`stub gemini listening on http://127.0.0.1:${PORT}`);
});

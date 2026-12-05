import "./load-env";

/**
 * Read-only reachability probe for registered sources.
 *
 * It performs exactly the retrieval the engine would perform — robots.txt first,
 * then the page, with the source's allow-list — and prints what came back. It
 * does not activate the source, parse opportunities, or write any record, so it
 * is safe to run against a source whose governance review is outstanding.
 *
 *   npm run pilot:sources -- afdb grants-gov
 */
import {
  closeDatabase,
  getDatabase,
  isDatabaseConfigured,
} from "@/modules/database/client";
import { systemContext } from "@/modules/auth/access";
import * as discoveryRepo from "@/modules/discovery/repositories";
import { createFetcher } from "@/modules/discovery/retrieval/fetcher";
import { RetrievalError } from "@/modules/discovery/retrieval/http-client";
import { documentFromHtml } from "@/modules/discovery/extraction/document";

async function main(): Promise<void> {
  if (!isDatabaseConfigured()) throw new Error("DATABASE_URL is not configured.");
  const slugs = process.argv.slice(2).filter((arg) => !arg.startsWith("-"));
  if (slugs.length === 0) throw new Error("Pass at least one source slug.");

  const db = getDatabase();
  const admin = systemContext("admin_console");
  const sources = await discoveryRepo.listSources(db, admin);
  const bySlug = new Map(sources.map((source) => [source.slug, source]));
  const fetcher = createFetcher();

  for (const slug of slugs) {
    const source = bySlug.get(slug);
    if (!source) {
      console.log(JSON.stringify({ slug, outcome: "not_registered" }));
      continue;
    }
    try {
      const page = await fetcher.fetch(source.baseUrl, {
        allowedDomains: source.allowedDomains,
      });
      const document = documentFromHtml(page.body, page.finalUrl);
      console.log(
        JSON.stringify({
          slug,
          status: source.status,
          httpStatus: page.status,
          finalUrl: page.finalUrl,
          bytes: page.body.length,
          title: document.title,
          textChars: document.text.length,
          opportunityLinks: document.links.length,
        }),
      );
    } catch (error) {
      console.log(
        JSON.stringify({
          slug,
          status: source.status,
          outcome: "retrieval_failed",
          errorClass: error instanceof RetrievalError ? error.code : "unexpected",
          message: error instanceof Error ? error.message.slice(0, 200) : "unknown",
        }),
      );
    }
  }
}

main()
  .catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: "pilot_failed",
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });

import "./load-env";

import { readFile } from "node:fs/promises";
import path from "node:path";

import {
  closeDatabase,
  getDatabase,
  isDatabaseConfigured,
} from "@/modules/database/client";
import {
  applyManifestApplication,
  planManifestApplication,
} from "@/modules/discovery/governance/manifest-apply";
import { parseManifest } from "@/modules/discovery/governance/manifest";

/**
 * The committed governance manifest.
 *
 *   npm run source:manifest -- validate
 *   npm run source:manifest -- plan
 *   npm run source:manifest -- apply --confirm
 *
 * `plan` is the dry run: it reads the database, prints what would change and
 * why an entry would be refused, and writes nothing. `apply` repeats the plan
 * and refuses to run without `--confirm`, because the manifest can activate a
 * source and that is never an accident.
 */

const DEFAULT_FILE = "governance/source-governance.manifest.json";

interface Options {
  readonly command: string;
  readonly file: string;
  readonly confirm: boolean;
  readonly allowPartial: boolean;
}

function parse(argv: readonly string[]): Options {
  const [command = "plan", ...rest] = argv;
  const flags = new Map<string, string>();
  const switches = new Set<string>();
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    if (!token || !token.startsWith("--")) continue;
    const key = token.slice(2);
    const value = rest[index + 1];
    if (value === undefined || value.startsWith("--")) {
      switches.add(key);
      continue;
    }
    flags.set(key, value);
    index += 1;
  }
  return {
    command,
    file: flags.get("file") ?? DEFAULT_FILE,
    confirm: switches.has("confirm"),
    allowPartial: switches.has("allow-partial"),
  };
}

async function loadManifest(file: string) {
  const resolved = path.resolve(process.cwd(), file);
  const raw = await readFile(resolved, "utf8");
  const parsed = parseManifest(JSON.parse(raw) as unknown);
  return { manifest: parsed, resolved };
}

async function main() {
  const options = parse(process.argv.slice(2));
  const { manifest, resolved } = await loadManifest(options.file);

  if (options.command === "validate") {
    console.log(
      JSON.stringify(
        {
          event: "manifest_valid",
          file: path.relative(process.cwd(), resolved),
          manifestVersion: manifest.manifestVersion,
          sources: manifest.sources.length,
          decisions: manifest.sources.reduce<Record<string, number>>((counts, entry) => {
            counts[entry.decision] = (counts[entry.decision] ?? 0) + 1;
            return counts;
          }, {}),
        },
        null,
        2,
      ),
    );
    return;
  }

  if (!isDatabaseConfigured()) throw new Error("DATABASE_URL is not configured.");
  const db = getDatabase();

  try {
    if (options.command === "plan") {
      const plan = await planManifestApplication(db, manifest);
      console.log(JSON.stringify({ event: "manifest_plan", ...plan }, null, 2));
      if (plan.counts.refuse > 0) process.exitCode = 2;
      return;
    }

    if (options.command === "apply") {
      const result = await applyManifestApplication(db, manifest, {
        confirm: options.confirm,
        allowPartial: options.allowPartial,
      });
      console.log(JSON.stringify({ event: "manifest_applied", ...result }, null, 2));
      return;
    }

    throw new Error(`Unknown command "${options.command}". Use validate, plan or apply.`);
  } finally {
    await closeDatabase();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});

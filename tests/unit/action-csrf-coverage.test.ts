import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Every server action that mutates state must validate the double-submit CSRF
 * token. This is a static check over `src/app/actions`: an exported action
 * either calls `guardCsrf` itself or delegates to a function in the same file
 * that does. It exists because a missing guard is invisible in a code review of
 * one action but obvious across the whole directory.
 */
const ACTIONS_DIR = join(process.cwd(), 'src/app/actions');

type Block = { name: string; body: string; exported: boolean };

function blocksOf(source: string): Block[] {
  const blocks: Block[] = [];
  const pattern = /(export\s+)?async function\s+([A-Za-z0-9_]+)\s*\(/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    const start = match.index;
    const next = source.indexOf('\nasync function ', start + 1);
    const nextExport = source.indexOf('\nexport ', start + 1);
    const ends = [next, nextExport].filter((index) => index > 0);
    const end = ends.length > 0 ? Math.min(...ends) : source.length;
    blocks.push({
      name: match[2] as string,
      body: source.slice(start, end),
      exported: Boolean(match[1]),
    });
  }
  return blocks;
}

describe('server action CSRF coverage', () => {
  const files = readdirSync(ACTIONS_DIR).filter(
    (file) => file.endsWith('.ts') && file !== 'helpers.ts',
  );

  it('finds action files to inspect', () => {
    expect(files.length).toBeGreaterThan(5);
  });

  it('guards every exported action, directly or through a local helper', () => {
    const unguarded: string[] = [];

    for (const file of files) {
      const source = readFileSync(join(ACTIONS_DIR, file), 'utf8');
      const blocks = blocksOf(source);
      const guardedHelpers = new Set(
        blocks
          .filter((block) => !block.exported && block.body.includes('guardCsrf'))
          .map((b) => b.name),
      );

      for (const block of blocks.filter((candidate) => candidate.exported)) {
        const direct = block.body.includes('guardCsrf');
        const delegated = [...guardedHelpers].some((helper) =>
          new RegExp(`\\b${helper}\\s*\\(`).test(block.body),
        );
        if (!direct && !delegated) unguarded.push(`${file}:${block.name}`);
      }
    }

    expect(unguarded).toEqual([]);
  });
});

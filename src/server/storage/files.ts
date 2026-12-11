/**
 * Private document storage.
 *
 * Bytes live on a filesystem directory outside `public/`, under keys the server
 * generates. A client never supplies a path: the key is built from the owning
 * scope and a random identifier, and every read validates the key's shape before
 * it touches the disk, so `..` cannot escape the root.
 *
 * Deployment note: this is local disk. A multi-instance or serverless deployment
 * needs a shared object store; until then, documents uploaded to one instance are
 * not visible to another, and the workspace says storage is local.
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

const KEY_PATTERN =
  /^(user|organisation)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class StorageConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageConfigurationError';
  }
}

/** Resolved storage root. Refuses a directory that a web server could serve. */
export function getStorageRoot(env: Record<string, string | undefined> = process.env): string {
  const configured = env.DOCUMENT_STORAGE_DIR?.trim();
  const root = path.resolve(
    configured && configured.length > 0 ? configured : '.storage/documents',
  );
  const publicDir = path.resolve('public');

  if (root === publicDir || root.startsWith(`${publicDir}${path.sep}`)) {
    throw new StorageConfigurationError(
      'DOCUMENT_STORAGE_DIR must be outside the public directory: documents are private.',
    );
  }

  return root;
}

export type StorageScope = { kind: 'user' | 'organisation'; id: string };

/** Server-generated key. The original filename is never part of it. */
export function buildStorageKey(scope: StorageScope): string {
  return `${scope.kind}/${scope.id}/${randomUUID()}`;
}

export function isValidStorageKey(key: string): boolean {
  return KEY_PATTERN.test(key);
}

function resolveKey(root: string, key: string): string {
  if (!isValidStorageKey(key)) {
    throw new StorageConfigurationError('Invalid storage key.');
  }
  const resolved = path.resolve(root, key);
  if (!resolved.startsWith(`${root}${path.sep}`)) {
    throw new StorageConfigurationError('Invalid storage key.');
  }
  return resolved;
}

export function checksumOf(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export async function writeObject(
  key: string,
  bytes: Uint8Array,
  env: Record<string, string | undefined> = process.env,
): Promise<{ path: string; checksumSha256: string }> {
  const root = getStorageRoot(env);
  const target = resolveKey(root, key);

  await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  await writeFile(target, bytes, { mode: 0o600 });

  return { path: target, checksumSha256: checksumOf(bytes) };
}

export async function readObject(
  key: string,
  env: Record<string, string | undefined> = process.env,
): Promise<Uint8Array> {
  const root = getStorageRoot(env);
  return readFile(resolveKey(root, key));
}

export async function objectSize(
  key: string,
  env: Record<string, string | undefined> = process.env,
): Promise<number | null> {
  try {
    const info = await stat(resolveKey(getStorageRoot(env), key));
    return info.isFile() ? info.size : null;
  } catch {
    return null;
  }
}

export async function removeObject(
  key: string,
  env: Record<string, string | undefined> = process.env,
): Promise<void> {
  try {
    await unlink(resolveKey(getStorageRoot(env), key));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

/** Honest storage status for the interface: local disk, not an object store. */
export function describeStorage(env: Record<string, string | undefined> = process.env): {
  kind: 'local_disk';
  root: string;
  sharedAcrossInstances: false;
} {
  return { kind: 'local_disk', root: getStorageRoot(env), sharedAcrossInstances: false };
}

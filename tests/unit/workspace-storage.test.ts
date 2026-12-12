import { describe, expect, it } from 'vitest';
import {
  buildStorageKey,
  checksumOf,
  describeStorage,
  getStorageRoot,
  isValidStorageKey,
  StorageConfigurationError,
} from '@/server/storage/files';

const USER = '11111111-1111-4111-8111-111111111111';
const ORG = '22222222-2222-4222-8222-222222222222';

describe('document storage keys', () => {
  it('generates a key from the scope and a random identifier, never a filename', () => {
    const key = buildStorageKey({ kind: 'user', id: USER });
    expect(key.startsWith(`user/${USER}/`)).toBe(true);
    expect(isValidStorageKey(key)).toBe(true);
    expect(key).not.toContain('invoice');
    expect(
      buildStorageKey({ kind: 'organisation', id: ORG }).startsWith(`organisation/${ORG}/`),
    ).toBe(true);
  });

  it('generates a distinct key every time', () => {
    const first = buildStorageKey({ kind: 'user', id: USER });
    const second = buildStorageKey({ kind: 'user', id: USER });
    expect(first).not.toBe(second);
  });

  it('rejects traversal, absolute paths and free-form names', () => {
    for (const key of [
      '../secrets',
      `user/${USER}/../../etc/passwd`,
      '/etc/passwd',
      `user/${USER}/not-a-uuid`,
      `user/${USER}/invoice.pdf`,
      `public/${USER}/${USER}`,
    ]) {
      expect(isValidStorageKey(key), key).toBe(false);
    }
  });

  it('hashes content deterministically', () => {
    const bytes = new TextEncoder().encode('same content');
    expect(checksumOf(bytes)).toBe(checksumOf(bytes));
    expect(checksumOf(bytes)).toHaveLength(64);
    expect(checksumOf(new TextEncoder().encode('other'))).not.toBe(checksumOf(bytes));
  });
});

describe('storage configuration', () => {
  it('defaults outside the public directory', () => {
    const root = getStorageRoot({});
    expect(root).toContain('.storage');
    expect(root).not.toContain(`${process.cwd()}/public`);
  });

  it('refuses a directory a web server could serve', () => {
    expect(() => getStorageRoot({ DOCUMENT_STORAGE_DIR: 'public/uploads' })).toThrow(
      StorageConfigurationError,
    );
  });

  it('describes itself honestly as local disk, not a shared object store', () => {
    const description = describeStorage({ DOCUMENT_STORAGE_DIR: '.storage/test-documents' });
    expect(description.kind).toBe('local_disk');
    expect(description.sharedAcrossInstances).toBe(false);
  });
});

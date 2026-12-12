import { describe, expect, it } from 'vitest';
import {
  ALLOWED_UPLOADS,
  MAX_UPLOAD_BYTES,
  extensionOf,
  sniffBytes,
  validateUpload,
} from '@/modules/workspace/upload-policy';

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const ZIP = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
const TEXT = new TextEncoder().encode('Company registration number: RC 1234567\n');
const BINARY = new Uint8Array([0x00, 0x01, 0x02, 0x03, 0xff, 0xfe]);

function upload(fileName: string, bytes: Uint8Array, declaredMime?: string) {
  return validateUpload({ fileName, bytes, declaredMime });
}

describe('upload policy', () => {
  it('accepts a real PDF with the right declared type', () => {
    const result = upload('audited-accounts.pdf', PDF, 'application/pdf');
    expect(result).toMatchObject({ ok: true, extension: 'pdf', mimeType: 'application/pdf' });
  });

  it('accepts an image and an OOXML container', () => {
    expect(upload('scan.png', PNG, 'image/png').ok).toBe(true);
    expect(upload('photo.jpg', JPEG, 'image/jpeg').ok).toBe(true);
    expect(
      upload(
        'accounts.xlsx',
        ZIP,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ).ok,
    ).toBe(true);
  });

  it('accepts plain text that decodes as UTF-8', () => {
    expect(upload('notes.txt', TEXT, 'text/plain').ok).toBe(true);
  });

  it('rejects an empty file', () => {
    const result = upload('empty.pdf', new Uint8Array(), 'application/pdf');
    expect(result).toMatchObject({ ok: false, code: 'empty' });
  });

  it('rejects a file over the 25 MiB limit before reading its type', () => {
    const result = upload('huge.pdf', new Uint8Array(MAX_UPLOAD_BYTES + 1), 'application/pdf');
    expect(result).toMatchObject({ ok: false, code: 'too_large' });
    if (!result.ok) expect(result.message).toContain('25 MiB');
  });

  it('rejects types that a browser would execute', () => {
    for (const name of ['page.html', 'icon.svg', 'script.js', 'setup.exe', 'archive.zip']) {
      const result = upload(name, TEXT, 'text/plain');
      expect(result, name).toMatchObject({ ok: false, code: 'unsupported_type' });
    }
  });

  it('rejects a file whose bytes contradict its name', () => {
    const result = upload('certificate.pdf', PNG, 'application/pdf');
    expect(result).toMatchObject({ ok: false, code: 'type_mismatch' });
    if (!result.ok) expect(result.message).toContain('not pdf');
  });

  it('rejects a declared type that contradicts the extension', () => {
    const result = upload('certificate.pdf', PDF, 'image/png');
    expect(result).toMatchObject({ ok: false, code: 'type_mismatch' });
  });

  it('treats application/octet-stream as "not declared" rather than a mismatch', () => {
    expect(upload('certificate.pdf', PDF, 'application/octet-stream').ok).toBe(true);
  });

  it('rejects bytes that match no accepted format', () => {
    const result = upload('mystery.txt', BINARY, 'text/plain');
    expect(result).toMatchObject({ ok: false, code: 'suspicious_content' });
  });

  it('sniffs the four signatures it claims to know', () => {
    expect(sniffBytes(PDF)).toBe('pdf');
    expect(sniffBytes(PNG)).toBe('png');
    expect(sniffBytes(JPEG)).toBe('jpeg');
    expect(sniffBytes(ZIP)).toBe('zip');
    expect(sniffBytes(TEXT)).toBe('text');
    expect(sniffBytes(BINARY)).toBeNull();
  });

  it('reads the extension case-insensitively and rejects a bare name', () => {
    expect(extensionOf('Report.PDF')).toBe('pdf');
    expect(extensionOf('report')).toBe('');
  });

  it('never allows a type it does not list', () => {
    const extensions = ALLOWED_UPLOADS.map((entry) => entry.extension);
    expect(extensions).not.toContain('html');
    expect(extensions).not.toContain('svg');
    expect(extensions).not.toContain('js');
  });
});

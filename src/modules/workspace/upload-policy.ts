/**
 * Upload policy: what CARAVAN will accept, decided from the bytes rather than
 * from the filename or the browser's content type.
 *
 * No malware scanner is integrated in this build. Files are therefore accepted
 * as stored, never as scanned, and the interface says so on every upload.
 */

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

type Sniffed = 'pdf' | 'png' | 'jpeg' | 'zip' | 'text';

type AllowedUpload = {
  extension: string;
  mimeType: string;
  sniffed: Sniffed;
  label: string;
};

/**
 * Deliberately short. HTML, SVG and JavaScript are excluded because they are
 * executed or embedded by browsers when served, which turns a "document" into
 * a script host.
 */
export const ALLOWED_UPLOADS: readonly AllowedUpload[] = [
  { extension: 'pdf', mimeType: 'application/pdf', sniffed: 'pdf', label: 'PDF' },
  { extension: 'png', mimeType: 'image/png', sniffed: 'png', label: 'PNG image' },
  { extension: 'jpg', mimeType: 'image/jpeg', sniffed: 'jpeg', label: 'JPEG image' },
  { extension: 'jpeg', mimeType: 'image/jpeg', sniffed: 'jpeg', label: 'JPEG image' },
  {
    extension: 'docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    sniffed: 'zip',
    label: 'Word document',
  },
  {
    extension: 'xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    sniffed: 'zip',
    label: 'Excel workbook',
  },
  {
    extension: 'pptx',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    sniffed: 'zip',
    label: 'PowerPoint presentation',
  },
  { extension: 'txt', mimeType: 'text/plain', sniffed: 'text', label: 'Plain text' },
];

const MIME_ALIASES: Record<string, string> = {
  'application/octet-stream': '',
  'application/x-pdf': 'application/pdf',
  'image/jpg': 'image/jpeg',
};

export type UploadRejectionCode =
  'empty' | 'too_large' | 'unsupported_type' | 'type_mismatch' | 'suspicious_content';

export type UploadDecision =
  | { ok: true; extension: string; mimeType: string; sizeBytes: number }
  | { ok: false; code: UploadRejectionCode; message: string };

export function extensionOf(fileName: string): string {
  const match = /\.([a-z0-9]+)$/i.exec(fileName.trim());
  return match ? match[1]!.toLowerCase() : '';
}

/** The bytes, not the name, decide what a file is. */
export function sniffBytes(bytes: Uint8Array): Sniffed | null {
  const startsWith = (signature: readonly number[], offset = 0) =>
    bytes.length >= offset + signature.length &&
    signature.every((byte, index) => bytes[offset + index] === byte);

  if (startsWith([0x25, 0x50, 0x44, 0x46, 0x2d])) return 'pdf';
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (startsWith([0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith([0x50, 0x4b, 0x03, 0x04])) return 'zip';

  const sample = bytes.subarray(0, 4096);
  if (sample.includes(0x00)) return null;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(sample);
    return 'text';
  } catch {
    return null;
  }
}

function normalizeDeclaredMime(declared: string): string {
  const value = declared.trim().toLowerCase().split(';')[0] ?? '';
  return MIME_ALIASES[value] ?? value;
}

/**
 * Validates one upload. `declaredMime` is advisory: a mismatch between the
 * declared type and the detected type is a rejection, not a silent override.
 */
export function validateUpload(input: {
  fileName: string;
  declaredMime?: string | null;
  bytes: Uint8Array;
}): UploadDecision {
  const sizeBytes = input.bytes.byteLength;

  if (sizeBytes === 0) {
    return { ok: false, code: 'empty', message: 'The file is empty.' };
  }
  if (sizeBytes > MAX_UPLOAD_BYTES) {
    return {
      ok: false,
      code: 'too_large',
      message: `Files must be 25 MiB or smaller. This one is ${(sizeBytes / (1024 * 1024)).toFixed(1)} MiB.`,
    };
  }

  const extension = extensionOf(input.fileName);
  const allowed = ALLOWED_UPLOADS.find((entry) => entry.extension === extension);
  if (!allowed) {
    return {
      ok: false,
      code: 'unsupported_type',
      message:
        'That file type is not accepted. Upload a PDF, PNG or JPEG image, a Word, Excel or PowerPoint file, or plain text.',
    };
  }

  const sniffed = sniffBytes(input.bytes);
  if (sniffed === null) {
    return {
      ok: false,
      code: 'suspicious_content',
      message: 'The file content does not match any accepted document format.',
    };
  }
  if (sniffed !== allowed.sniffed) {
    return {
      ok: false,
      code: 'type_mismatch',
      message: `The file is named .${extension} but its content is not ${allowed.label.toLowerCase()}. Rename it to match its real format, or export it again.`,
    };
  }

  const declared = normalizeDeclaredMime(input.declaredMime ?? '');
  if (declared && declared !== allowed.mimeType) {
    return {
      ok: false,
      code: 'type_mismatch',
      message: `The browser reported ${declared}, but a .${extension} file must be ${allowed.mimeType}.`,
    };
  }

  return { ok: true, extension, mimeType: allowed.mimeType, sizeBytes };
}

/** The accepted types, for the upload form's `accept` attribute and help text. */
export const ACCEPT_ATTRIBUTE = ALLOWED_UPLOADS.map((entry) => `.${entry.extension}`).join(',');

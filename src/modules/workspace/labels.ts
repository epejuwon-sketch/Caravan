import type { ChecklistSource, DocumentCategory } from '@/server/db/schema/enums';

export const CHECKLIST_SOURCE_LABELS: Record<ChecklistSource, string> = {
  opportunity_requirement: 'Stated by the funding provider',
  applicant_task: 'Your own task',
  caravan_suggestion: 'CARAVAN suggestion',
};

export const CHECKLIST_SOURCE_HINTS: Record<ChecklistSource, string> = {
  opportunity_requirement:
    'Taken from the opportunity record as published. CARAVAN did not add, remove or reword it.',
  applicant_task: 'Created by you. It is not a requirement of the funding provider.',
  caravan_suggestion:
    'Suggested by CARAVAN to help you prepare. It is not a requirement and does not affect eligibility.',
};

export const DOCUMENT_CATEGORY_LABELS: Record<DocumentCategory, string> = {
  business_registration: 'Business registration',
  financial: 'Financial statements',
  tax: 'Tax records',
  legal: 'Legal documents',
  identification: 'Identification',
  technical_proposal: 'Technical proposal',
  certificate: 'Certificate',
  reference: 'Reference or letter of support',
  other: 'Other',
};

export const DOCUMENT_CATEGORIES = Object.keys(DOCUMENT_CATEGORY_LABELS) as DocumentCategory[];

export function documentCategoryLabel(category: string): string {
  return DOCUMENT_CATEGORY_LABELS[category as DocumentCategory] ?? 'Other';
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

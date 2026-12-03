import { LegalDocumentView } from "@/components/ui/legal-document";
import { TERMS } from "@/content/legal";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  title: TERMS.title,
  description: TERMS.summary,
  path: "/terms",
});

export default function TermsPage() {
  return <LegalDocumentView document={TERMS} />;
}

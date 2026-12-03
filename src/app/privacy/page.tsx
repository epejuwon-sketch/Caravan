import { LegalDocumentView } from "@/components/ui/legal-document";
import { PRIVACY } from "@/content/legal";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  title: PRIVACY.title,
  description: PRIVACY.summary,
  path: "/privacy",
});

export default function PrivacyPage() {
  return <LegalDocumentView document={PRIVACY} />;
}

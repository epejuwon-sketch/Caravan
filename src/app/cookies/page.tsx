import { LegalDocumentView } from "@/components/ui/legal-document";
import { COOKIES } from "@/content/legal";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  title: COOKIES.title,
  description: COOKIES.summary,
  path: "/cookies",
});

export default function CookiesPage() {
  return <LegalDocumentView document={COOKIES} />;
}

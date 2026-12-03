import { FinalCta } from "@/components/home/final-cta";
import { PathwayGrid } from "@/components/home/pathway-grid";
import { Callout } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { APPLICANT_TYPES } from "@/content/applicant-types";
import { getPublicPage } from "@/content/pages";
import { pageMetadata } from "@/lib/seo";

const page = getPublicPage("/who-we-serve");

export const metadata = pageMetadata({
  title: page.title,
  description: page.description,
  path: page.path,
});

export default function WhoWeServePage() {
  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Who we serve"
          title="Find the pathway that matches you"
          lead="Funding works differently depending on who is applying. Choose the pathway closest to your situation to see the funding needs, documents and questions that matter."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/who-we-serve", label: "Who we serve" },
          ]}
        />
      </div>

      <Section
        id="pathways"
        eyebrow="Pathways"
        title={`${APPLICANT_TYPES.length} applicant pathways`}
        description="Each pathway explains the funding needs of that group and what CARAVAN intends to provide. None of them claims a working matching engine."
      >
        <PathwayGrid />
      </Section>

      <Section
        id="note"
        eyebrow="Before you choose"
        title="What the pathways are, and are not"
      >
        <div className="grid gap-6 lg:grid-cols-2">
          <Callout tone="info" title="They are guidance, not eligibility decisions">
            <p>
              A pathway describes the typical funding landscape for an applicant type. It
              does not decide eligibility: that belongs to each funder and to the specific
              programme. When eligibility checking ships, every result will state its
              reason.
            </p>
          </Callout>
          <Callout tone="warning" title="No matching is live yet">
            <p>
              There is no opportunity catalogue, no account and no saved profile. The
              pathways are a way to read about your funding context today and will become
              the entry point to matching when that feature ships.
            </p>
          </Callout>
        </div>
      </Section>

      <FinalCta />
    </>
  );
}

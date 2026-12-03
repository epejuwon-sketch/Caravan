import { FinalCta } from "@/components/home/final-cta";
import { HowItWorksSteps } from "@/components/home/how-it-works-steps";
import { TrustSection } from "@/components/home/trust-section";
import { FaqList } from "@/components/ui/faq-list";
import { PageHeader } from "@/components/ui/page-header";
import { Card, Section } from "@/components/ui/section";
import { HOW_IT_WORKS_FAQS } from "@/content/faqs";
import { getPublicPage } from "@/content/pages";
import { pageMetadata } from "@/lib/seo";

const page = getPublicPage("/how-it-works");

export const metadata = pageMetadata({
  title: page.title,
  description: page.description,
  path: page.path,
});

const STATUS_VOCABULARY = [
  ["Discovered", "A lead exists. Nothing is claimed about its accuracy."],
  ["Under review", "A reviewer is checking the funder, amount, eligibility and dates."],
  ["Verified", "Evidence is stored and a named reviewer has signed off."],
  [
    "Published",
    "The record is visible publicly with provenance and a last-checked date.",
  ],
  ["Expired", "The closing date has passed; the record stays visible and labelled."],
  ["Withdrawn", "The funder removed the programme; the record is labelled, not deleted."],
] as const;

export default function HowItWorksPage() {
  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="How it works"
          title="From a funding need to a prepared application"
          lead="The intended journey in seven steps, with each step labelled available or planned so the difference is never hidden."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/how-it-works", label: "How it works" },
          ]}
        />
      </div>

      <Section
        id="journey"
        eyebrow="The journey"
        title="Seven steps"
        description="Steps two to seven are planned. Step one works today: the pathways explain what each applicant type needs."
      >
        <HowItWorksSteps />
      </Section>

      <Section
        id="verification"
        eyebrow="Verification"
        title="How an opportunity becomes trustworthy"
        description="Verification is a human process with a stored audit trail. It is not a model's opinion."
      >
        <TrustSection />

        <div className="mt-12">
          <h3 className="text-lg font-semibold tracking-tight text-caravan-ink">
            Lifecycle states
          </h3>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-caravan-muted">
            Every record moves through explicit states. Only <code>PUBLISHED</code>{" "}
            records appear in public results.
          </p>
          <div className="mt-6 overflow-x-auto rounded-[var(--radius-card)] border border-caravan-line">
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">
                Opportunity lifecycle states and what each one means
              </caption>
              <thead className="bg-caravan-charcoal text-xs tracking-[0.12em] text-caravan-muted uppercase">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">
                    State
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Meaning
                  </th>
                </tr>
              </thead>
              <tbody>
                {STATUS_VOCABULARY.map(([state, meaning]) => (
                  <tr key={state} className="border-t border-caravan-line">
                    <th
                      scope="row"
                      className="px-4 py-3 font-mono text-xs text-caravan-gold"
                    >
                      {state}
                    </th>
                    <td className="px-4 py-3 text-caravan-muted">{meaning}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Section>

      <Section
        id="today"
        eyebrow="Today"
        title="What is live, and what is not"
        description="A short, blunt summary so no step above is mistaken for a working service."
      >
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <h3 className="text-base font-semibold text-caravan-ink">Available now</h3>
            <ul className="mt-3 space-y-2 text-sm leading-relaxed text-caravan-muted">
              <li>Public website and applicant pathways</li>
              <li>Funding category structure</li>
              <li>System status and readiness reporting</li>
              <li>An opportunity page that states honestly that nothing is published</li>
            </ul>
          </Card>
          <Card>
            <h3 className="text-base font-semibold text-caravan-ink">
              Not available yet
            </h3>
            <ul className="mt-3 space-y-2 text-sm leading-relaxed text-caravan-muted">
              <li>Accounts, sign-in and organisation profiles</li>
              <li>The opportunity catalogue and search</li>
              <li>Eligibility matching and readiness tracking</li>
              <li>Document upload, applications and payments</li>
            </ul>
          </Card>
        </div>
      </Section>

      <Section id="faq" eyebrow="Questions" title="Practical answers">
        <FaqList items={HOW_IT_WORKS_FAQS} idPrefix="how" />
      </Section>

      <FinalCta />
    </>
  );
}

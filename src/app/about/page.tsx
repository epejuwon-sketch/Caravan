import { FinalCta } from "@/components/home/final-cta";
import { TrustSection } from "@/components/home/trust-section";
import { PageHeader } from "@/components/ui/page-header";
import { Card, Section } from "@/components/ui/section";
import { getPublicPage } from "@/content/pages";
import { pageMetadata } from "@/lib/seo";

const page = getPublicPage("/about");

export const metadata = pageMetadata({
  title: page.title,
  description: page.description,
  path: page.path,
});

const PROBLEMS = [
  {
    title: "Information is scattered",
    body: "Opportunities sit across funder websites, PDFs, newsletters and social posts, each with its own vocabulary and deadlines.",
  },
  {
    title: "Claims are hard to check",
    body: "Aggregators repeat each other, amounts go stale, and a listing rarely shows where the information came from or when it was last confirmed.",
  },
  {
    title: "Effort is wasted late",
    body: "Applicants discover document requirements days before a deadline, or apply to programmes they were never eligible for.",
  },
  {
    title: "Scams exploit the gap",
    body: "Where real information is hard to verify, fraudulent 'application agents' thrive. Clear provenance is a defence.",
  },
] as const;

const COMMITMENTS = [
  "No opportunity is published without a named reviewer and stored source evidence.",
  "Automated discovery can create a lead, never a verified listing.",
  "Funding structure, currency and eligibility are stated in the funder's terms, not paraphrased into optimism.",
  "Expired and withdrawn programmes are labelled, not quietly removed.",
  "Corrections are treated as a normal part of the process, not an embarrassment.",
] as const;

export default function AboutPage() {
  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="About"
          title="A funding platform built on evidence"
          lead="CARAVAN exists to make legitimate funding opportunities easier to find, easier to understand and harder to misrepresent — starting with Nigeria."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/about", label: "About" },
          ]}
        />
      </div>

      <Section
        id="purpose"
        eyebrow="Purpose"
        title="Why this platform exists"
        description="Funding information is abundant and unreliable at the same time. CARAVAN's job is to reduce that gap without pretending to be the funder."
      >
        <div className="grid gap-10 lg:grid-cols-[1.1fr_0.9fr]">
          <div className="space-y-4 text-sm leading-relaxed text-caravan-muted">
            <p>
              Individuals, founders, nonprofits, hospitals, schools and established
              companies all need external funding to do work that matters. Finding the
              right programme is only part of the problem: understanding eligibility,
              assembling documents and meeting a deadline is where most applications are
              lost.
            </p>
            <p>
              CARAVAN is being built as an organising layer between funders&rsquo;
              published information and the people who need it. It does not award funding,
              assess applications or replace the funder&rsquo;s own process. It makes the
              process legible.
            </p>
            <p>
              The platform starts in Nigeria because that is where the team can verify
              sources properly. International expansion, beginning with the United
              Kingdom, is planned but not live.
            </p>
          </div>

          <Card>
            <h2 className="text-sm font-semibold tracking-[0.12em] text-caravan-gold uppercase">
              What CARAVAN is not
            </h2>
            <ul className="mt-4 space-y-3 text-sm leading-relaxed text-caravan-muted">
              <li>Not a funder, grant-maker or investor.</li>
              <li>Not a broker or agent for any programme.</li>
              <li>Not a guarantee of eligibility, funding or success.</li>
              <li>Not financial, legal, tax or immigration advice.</li>
              <li>Not a place where unverified leads are dressed up as opportunities.</li>
            </ul>
          </Card>
        </div>
      </Section>

      <Section
        id="problem"
        eyebrow="The problem"
        title="Four failures CARAVAN is designed to fix"
      >
        <ul className="grid gap-4 sm:grid-cols-2">
          {PROBLEMS.map((problem) => (
            <Card key={problem.title} as="li">
              <h3 className="text-base font-semibold text-caravan-ink">
                {problem.title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-caravan-muted">
                {problem.body}
              </p>
            </Card>
          ))}
        </ul>
      </Section>

      <Section
        id="approach"
        eyebrow="Approach"
        title="How the platform earns trust"
        description="These are engineering and editorial commitments, not marketing promises. Each one is backed by a rule in the system."
      >
        <TrustSection />
      </Section>

      <Section
        id="commitments"
        eyebrow="Commitments"
        title="What we will not compromise on"
      >
        <ul className="space-y-3">
          {COMMITMENTS.map((commitment) => (
            <li
              key={commitment}
              className="flex items-start gap-3 border-b border-caravan-line pb-3 text-sm leading-relaxed text-caravan-muted"
            >
              <span
                aria-hidden="true"
                className="mt-2 size-1.5 shrink-0 rounded-full bg-caravan-gold"
              />
              {commitment}
            </li>
          ))}
        </ul>
      </Section>

      <Section
        id="vision"
        eyebrow="Vision"
        title="Nigeria first, then carefully international"
        description="Expansion is a promise about rigour, not a marketing claim about coverage."
      >
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-4 text-sm leading-relaxed text-caravan-muted">
            <p>
              The first market is Nigeria, with Abuja and Lagos as the initial funding and
              policy centres. Coverage will be built category by category, with each
              record verified against a Nigerian or international funder&rsquo;s own
              publication.
            </p>
            <p>
              The United Kingdom is the planned first international market. When UK
              coverage begins, it will follow the same evidence standard: a named funder,
              an official source, a last-checked date and a human reviewer.
            </p>
            <p>
              Until then, the public website says plainly that UK coverage is not live.
              Currency and country presentation is configurable so that expansion does not
              require rewriting the platform.
            </p>
          </div>

          <Card>
            <h3 className="text-base font-semibold text-caravan-ink">
              What exists today
            </h3>
            <p className="mt-3 text-sm leading-relaxed text-caravan-muted">
              A public website, applicant pathways, a category structure, an honest
              opportunity empty state and a transparent status page. Accounts, the
              catalogue, applications, documents and payments are not implemented.
            </p>
            <p className="mt-4 text-sm leading-relaxed text-caravan-muted">
              Progress is reported against a capability register that distinguishes
              implemented, tested, verified and planned work.
            </p>
          </Card>
        </div>
      </Section>

      <FinalCta />
    </>
  );
}

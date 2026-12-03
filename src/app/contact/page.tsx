import { ContactForm } from "@/components/forms/contact-form";
import { Callout } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { getPublicPage } from "@/content/pages";
import { CONTACT_DELIVERY } from "@/content/site";
import { pageMetadata } from "@/lib/seo";

const page = getPublicPage("/contact");

export const metadata = pageMetadata({
  title: page.title,
  description: page.description,
  path: page.path,
});

export default function ContactPage() {
  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Contact"
          title="Talk to CARAVAN"
          lead="Questions about the platform, a correction to an opportunity record, or a coverage request — this is the place to raise it."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/contact", label: "Contact" },
          ]}
        />
      </div>

      <Section id="form" eyebrow="Send a message" title="Write to us">
        <div className="grid gap-10 lg:grid-cols-[1.4fr_0.6fr]">
          <div>
            <Callout tone="warning" title="Delivery is not connected in this build">
              <p>{CONTACT_DELIVERY.note}</p>
              <p className="mt-2">
                There is no email address or phone number to publish yet, and none is
                invented here. The form will tell you clearly that nothing was sent.
              </p>
            </Callout>
            <div className="mt-8">
              <ContactForm />
            </div>
          </div>

          <aside className="space-y-6 text-sm leading-relaxed text-caravan-muted">
            <div>
              <h3 className="text-sm font-semibold tracking-[0.12em] text-caravan-ink uppercase">
                Helpful details
              </h3>
              <ul className="mt-3 space-y-2">
                <li>
                  For a correction, include the opportunity title and its source URL.
                </li>
                <li>For coverage, name the country, sector and applicant type.</li>
                <li>For a technical issue, say which page and what you expected.</li>
              </ul>
            </div>

            <div>
              <h3 className="text-sm font-semibold tracking-[0.12em] text-caravan-ink uppercase">
                Please do not send
              </h3>
              <ul className="mt-3 space-y-2">
                <li>Identity documents, bank details or passwords.</li>
                <li>Confidential business or patient information.</li>
                <li>Anything you would not want stored on a web server.</li>
              </ul>
            </div>

            <div>
              <h3 className="text-sm font-semibold tracking-[0.12em] text-caravan-ink uppercase">
                Response times
              </h3>
              <p className="mt-3">
                No response is sent in this build because messages are not delivered. A
                response commitment will be published when delivery is connected.
              </p>
            </div>
          </aside>
        </div>
      </Section>
    </>
  );
}

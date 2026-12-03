import { Callout } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import type { LegalDocument } from "@/content/legal";

export function LegalDocumentView({ document }: { readonly document: LegalDocument }) {
  return (
    <article>
      <PageHeader
        eyebrow="Legal information"
        title={document.title}
        lead={document.summary}
        crumbs={[
          { href: "/", label: "Home" },
          { href: `/${document.slug}`, label: document.title },
        ]}
      />

      <div className="mx-auto w-full max-w-3xl px-6 py-12">
        <Callout tone="warning" title="Preliminary draft — requires legal review">
          <p>
            This document is a working draft prepared for the foundation build. It has not
            been reviewed by a qualified lawyer and must not be relied on as legal advice.
            It is published so the intended position is visible and reviewable, not to
            satisfy a compliance obligation.
          </p>
        </Callout>

        <p className="mt-6 font-mono text-xs text-caravan-muted">
          Draft date: {document.draftDate}
        </p>

        <nav aria-label="On this page" className="mt-8 border-y border-caravan-line py-4">
          <p className="text-xs tracking-[0.16em] text-caravan-muted uppercase">
            On this page
          </p>
          <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm">
            {document.sections.map((section) => (
              <li key={section.id}>
                <a
                  href={`#${section.id}`}
                  className="text-caravan-ink hover:text-caravan-gold-bright"
                >
                  {section.heading}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="mt-10 space-y-10">
          {document.sections.map((section) => (
            <section
              key={section.id}
              id={section.id}
              aria-labelledby={`${section.id}-heading`}
            >
              <h2
                id={`${section.id}-heading`}
                className="text-xl font-semibold tracking-tight text-caravan-ink"
              >
                {section.heading}
              </h2>
              <div className="mt-3 space-y-3 text-sm leading-relaxed text-caravan-muted">
                {section.paragraphs.map((paragraph) => (
                  <p key={paragraph}>{paragraph}</p>
                ))}
                {section.bullets ? (
                  <ul className="list-disc space-y-2 pl-5">
                    {section.bullets.map((bullet) => (
                      <li key={bullet}>{bullet}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </section>
          ))}
        </div>
      </div>
    </article>
  );
}

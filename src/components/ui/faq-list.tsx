import type { FaqItem } from "@/content/faqs";

export function FaqList({
  items,
  idPrefix,
}: {
  readonly items: readonly FaqItem[];
  readonly idPrefix: string;
}) {
  return (
    <div className="divide-y divide-caravan-line border-y border-caravan-line">
      {items.map((item, index) => {
        const id = `${idPrefix}-faq-${index + 1}`;
        return (
          <details key={item.question} className="group py-5">
            <summary className="flex cursor-pointer list-none items-start justify-between gap-6 text-left">
              <span className="text-base font-medium text-caravan-ink">
                {item.question}
              </span>
              <span
                aria-hidden="true"
                className="mt-0.5 font-mono text-sm text-caravan-gold transition-transform group-open:rotate-45"
              >
                +
              </span>
            </summary>
            <p
              id={id}
              className="mt-3 max-w-3xl text-sm leading-relaxed text-caravan-muted"
            >
              {item.answer}
            </p>
          </details>
        );
      })}
    </div>
  );
}

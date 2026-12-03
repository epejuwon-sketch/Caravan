import type { ReactNode } from "react";

import type { Crumb } from "@/components/ui/breadcrumbs";
import { BreadcrumbJsonLd, Breadcrumbs } from "@/components/ui/breadcrumbs";

export interface PageHeaderProps {
  readonly eyebrow?: string;
  readonly title: string;
  readonly lead: string;
  readonly crumbs?: readonly Crumb[];
  readonly children?: ReactNode;
}

export function PageHeader({ eyebrow, title, lead, crumbs, children }: PageHeaderProps) {
  return (
    <header className="border-b border-caravan-line/70 pt-10 pb-12 sm:pt-14">
      {crumbs ? (
        <>
          <Breadcrumbs items={crumbs} />
          <BreadcrumbJsonLd items={crumbs} />
        </>
      ) : null}
      {eyebrow ? (
        <p className="text-xs tracking-[0.18em] text-caravan-gold uppercase">{eyebrow}</p>
      ) : null}
      <h1 className="mt-3 max-w-3xl text-3xl leading-tight font-semibold tracking-tight text-balance sm:text-5xl">
        {title}
      </h1>
      <p className="mt-5 max-w-2xl text-base leading-relaxed text-caravan-muted sm:text-lg">
        {lead}
      </p>
      {children ? <div className="mt-8">{children}</div> : null}
    </header>
  );
}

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
    <header className="border-b border-caravan-line/70 pt-12 pb-14 sm:pt-20 sm:pb-16">
      {crumbs ? (
        <>
          <Breadcrumbs items={crumbs} />
          <BreadcrumbJsonLd items={crumbs} />
        </>
      ) : null}
      {eyebrow ? (
        <p className="text-[0.7rem] font-medium tracking-[0.24em] text-caravan-gold uppercase">
          {eyebrow}
        </p>
      ) : null}
      <h1 className="mt-4 max-w-4xl text-4xl leading-[1.05] font-semibold tracking-tight text-balance sm:text-6xl">
        {title}
      </h1>
      <p className="mt-6 max-w-2xl text-base leading-relaxed text-caravan-muted sm:text-lg">
        {lead}
      </p>
      {children ? <div className="mt-8">{children}</div> : null}
    </header>
  );
}

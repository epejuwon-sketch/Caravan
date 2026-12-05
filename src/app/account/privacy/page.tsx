import { redirect } from "next/navigation";

import { PrivacyPanel } from "@/components/auth/privacy-panel";
import { Callout } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { getActor } from "@/modules/auth/actor";

export const metadata = pageMetadata({
  title: "Privacy and your data",
  description: "Download or erase the data CARAVAN holds about you.",
  path: "/account/privacy",
  noindex: true,
});

export default async function AccountPrivacyPage() {
  const actor = await getActor();
  if (!actor) redirect("/login?next=/account/privacy");

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Account"
          title="Privacy and your data"
          lead="Your data, in your hands. Export a copy, or erase what the platform may erase."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/account", label: "Account" },
            { href: "/account/privacy", label: "Privacy" },
          ]}
        />
      </div>

      <Section eyebrow="Your data" title="Export and erasure">
        <div className="space-y-8">
          <Callout tone="info" title="What erasure keeps">
            Applications, awards, invoices and the audit trail are kept where they support
            a funding decision or a legal obligation. The export tells you what is held;
            the erasure report tells you what was removed.
          </Callout>
          <PrivacyPanel email={actor.email} />
        </div>
      </Section>
    </>
  );
}

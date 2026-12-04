import { redirect } from "next/navigation";

import { MfaPanel } from "@/components/auth/mfa-panel";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";
import { getMfaStatus } from "@/modules/security/mfa";

export const metadata = pageMetadata({
  title: "Account security",
  description: "Manage your CARAVAN second factor and recovery codes.",
  path: "/account/security",
  noindex: true,
});

export default async function AccountSecurityPage() {
  const actor = await getActor();
  if (!actor) redirect("/login?next=/account/security");

  const status = await getMfaStatus(getDatabase(), actor);

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Account"
          title="Security"
          lead="A second factor protects administrative and reviewer access. Enrol before an operator turns enforcement on."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/account", label: "Account" },
            { href: "/account/security", label: "Security" },
          ]}
        />
      </div>

      <Section eyebrow="Second factor" title="Authenticator app">
        <div className="max-w-2xl">
          <MfaPanel status={status} />
        </div>
      </Section>
    </>
  );
}

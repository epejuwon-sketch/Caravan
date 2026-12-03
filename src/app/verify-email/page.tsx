import {
  ResendVerificationForm,
  VerifyEmailPanel,
} from "@/components/auth/verify-email-panel";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  title: "Verify your email",
  description: "Confirm the email address on your CARAVAN account.",
  path: "/verify-email",
  noindex: true,
});

export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Account"
          title="Verify your email address"
          lead="Verification confirms that the address belongs to you and unlocks sign-in."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/register", label: "Create account" },
            { href: "/verify-email", label: "Verify email" },
          ]}
        />
      </div>

      <Section eyebrow="Verification" title="Confirm your address">
        <div className="max-w-md space-y-10">
          <VerifyEmailPanel {...(token ? { token } : {})} />
          <div>
            <h2 className="text-sm font-semibold tracking-[0.12em] text-caravan-ink uppercase">
              Need a new link?
            </h2>
            <div className="mt-4">
              <ResendVerificationForm />
            </div>
          </div>
        </div>
      </Section>
    </>
  );
}

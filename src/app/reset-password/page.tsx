import { ResetPasswordForm } from "@/components/auth/password-reset-forms";
import { Callout } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  title: "Choose a new password",
  description: "Set a new password for your CARAVAN account.",
  path: "/reset-password",
  noindex: true,
});

export default async function ResetPasswordPage({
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
          title="Choose a new password"
          lead="This link works once and expires after one hour. Setting a new password signs out every other session."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/login", label: "Sign in" },
            { href: "/reset-password", label: "New password" },
          ]}
        />
      </div>

      <Section eyebrow="Recovery" title="Set your password">
        <div className="max-w-md">
          {token ? (
            <ResetPasswordForm token={token} />
          ) : (
            <Callout tone="warning" title="This page needs a reset link">
              <p>
                Open the link from your reset email. If you do not have one, request a new
                link from the reset page.
              </p>
            </Callout>
          )}
        </div>
      </Section>
    </>
  );
}

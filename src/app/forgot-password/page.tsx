import { ForgotPasswordForm } from "@/components/auth/password-reset-forms";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  title: "Reset your password",
  description: "Request a password reset link for your CARAVAN account.",
  path: "/forgot-password",
  noindex: true,
});

export default function ForgotPasswordPage() {
  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Account"
          title="Reset your password"
          lead="Enter your email address and we will send a single-use link. The response is the same whether or not an account exists."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/login", label: "Sign in" },
            { href: "/forgot-password", label: "Reset password" },
          ]}
        />
      </div>

      <Section eyebrow="Recovery" title="Request a link">
        <div className="max-w-md">
          <ForgotPasswordForm />
        </div>
      </Section>
    </>
  );
}

import { RegisterForm } from "@/components/auth/register-form";
import { Callout } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { isAuthEmailConfigured } from "@/modules/auth/email";
import { isAuthUsable } from "@/modules/auth/readiness";

export const metadata = pageMetadata({
  title: "Create your account",
  description:
    "Create a CARAVAN account to save opportunities, track applications and manage organisation access.",
  path: "/register",
  noindex: true,
});

export default function RegisterPage() {
  const usable = isAuthUsable();
  const emailConfigured = isAuthEmailConfigured();

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Account"
          title="Create your account"
          lead="An account keeps your saved opportunities, documents and applications in one place. Verification protects your email address and your data."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/register", label: "Create account" },
          ]}
        />
      </div>

      <Section eyebrow="Registration" title="Your details">
        <div className="grid gap-10 lg:grid-cols-[0.55fr_0.45fr]">
          <div className="max-w-md">
            {!usable ? (
              <div className="mb-6">
                <Callout tone="warning" title="Sign-in is not configured in this build">
                  <p>
                    This deployment has no authentication secret, so account creation is
                    refused. Nothing you enter is stored.
                  </p>
                </Callout>
              </div>
            ) : null}
            <RegisterForm />
          </div>

          <aside className="space-y-6 text-sm leading-relaxed text-caravan-muted">
            <div>
              <h2 className="text-sm font-semibold tracking-[0.12em] text-caravan-ink uppercase">
                What happens next
              </h2>
              <ol className="mt-3 list-decimal space-y-2 pl-5">
                <li>We send a verification link to the address you enter.</li>
                <li>The link works once and expires after 24 hours.</li>
                <li>After verifying, you can sign in and use your account.</li>
              </ol>
            </div>

            <div>
              <h2 className="text-sm font-semibold tracking-[0.12em] text-caravan-ink uppercase">
                Email delivery
              </h2>
              <p className="mt-3">
                {emailConfigured
                  ? "Verification email is enabled for this build."
                  : "Transactional email delivery is not configured in this build, so registration returns an explicit error instead of pretending to send a message."}
              </p>
            </div>

            <div>
              <h2 className="text-sm font-semibold tracking-[0.12em] text-caravan-ink uppercase">
                What we store
              </h2>
              <p className="mt-3">
                Your email address, a password hash and the display name you choose.
                Passwords are hashed with Argon2id and never stored in readable form.
              </p>
            </div>
          </aside>
        </div>
      </Section>
    </>
  );
}

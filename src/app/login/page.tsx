import { Suspense } from "react";

import { LoginForm } from "@/components/auth/login-form";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";

export const metadata = pageMetadata({
  title: "Sign in",
  description: "Sign in to your CARAVAN account.",
  path: "/login",
  noindex: true,
});

export default function LoginPage() {
  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Account"
          title="Sign in"
          lead="Use the email address and password you registered with. Sessions end after seven days of inactivity, or after thirty days in total."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/login", label: "Sign in" },
          ]}
        />
      </div>

      <Section eyebrow="Access" title="Your CARAVAN account">
        <div className="max-w-md">
          <Suspense fallback={null}>
            <LoginForm />
          </Suspense>
        </div>
      </Section>
    </>
  );
}

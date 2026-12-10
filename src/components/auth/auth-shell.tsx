import type { ReactNode } from 'react';

export function AuthShell({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="container-page flex min-h-[70vh] items-center justify-center py-14">
      <div className="w-full max-w-md space-y-6">
        <div className="space-y-2 text-center">
          <p className="eyebrow">Account access</p>
          <h1 className="font-display text-3xl text-cream">{title}</h1>
          {subtitle ? <p className="text-sm text-muted">{subtitle}</p> : null}
        </div>
        <div className="rounded-sm border border-line bg-ink-900/70 p-6">{children}</div>
        {footer ? <div className="text-center text-sm text-muted">{footer}</div> : null}
      </div>
    </div>
  );
}

/** Shown when the environment has no database, instead of a form that cannot work. */
export function ConfigurationNotice({ feature }: { feature: string }) {
  return (
    <div className="container-page py-16">
      <div className="mx-auto max-w-xl rounded-sm border border-line bg-ink-900/70 p-6">
        <p className="eyebrow">Configuration required</p>
        <h1 className="mt-2 font-display text-2xl text-cream">{feature} is not available here</h1>
        <p className="mt-3 text-sm text-muted">
          This environment has no database connection configured, so accounts cannot be created or
          read. Set <code className="text-gold-300">DATABASE_URL</code> and run the migrations to
          enable it. Nothing is being simulated in the meantime.
        </p>
      </div>
    </div>
  );
}

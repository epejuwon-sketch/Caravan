import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { EmptyState } from '@/components/empty-state';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button-link';
import { FormSection } from '@/components/ui/field';
import { loadViewer } from '@/modules/identity/current-user';
import { loadInstitutionOverview } from '@/modules/provider/dashboard';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Institution overview' };
export const dynamic = 'force-dynamic';

const TYPE_LABELS: Record<string, string> = {
  hospital: 'Hospital or health organisation',
  university: 'University or research institution',
  ngo: 'Non-governmental organisation',
  government_agency: 'Government or public institution',
  foundation: 'Foundation',
  company: 'Company',
  sme: 'Small or medium enterprise',
  startup: 'Startup',
  cooperative: 'Cooperative',
  other: 'Other',
};

export default async function InstitutionsPage() {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured')
    return <ConfigurationNotice feature="Institution overview" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/institutions');

  const db = getDb();
  const rows = await loadInstitutionOverview(db, { actor: viewer.context.actor });

  return (
    <div className="container-page max-w-5xl space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Institutions</p>
        <h1 className="font-display text-3xl text-cream">Your institution overview</h1>
        <p className="max-w-2xl text-sm text-muted">
          Every organisation you belong to, with the activity it has recorded in CARAVAN. These
          figures count your own records only. A decision shown as released is one a funding
          provider has chosen to share.
        </p>
      </header>

      {rows.length === 0 ? (
        <EmptyState
          title="No organisation yet"
          description="Create an organisation for your hospital, university, NGO, agency or business to apply for funding as an institution."
          action={<ButtonLink href="/organisations">Open organisations</ButtonLink>}
        />
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line text-xs text-muted">
                <tr>
                  <th className="py-2 pr-4 font-normal">Organisation</th>
                  <th className="py-2 pr-4 font-normal">Type</th>
                  <th className="py-2 pr-4 font-normal">Your role</th>
                  <th className="py-2 pr-4 font-normal">Applications</th>
                  <th className="py-2 pr-4 font-normal">Decisions released</th>
                  <th className="py-2 font-normal">Programmes owned</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((row) => (
                  <tr key={row.organisationId}>
                    <td className="py-3 pr-4">
                      <Link
                        href={`/organisations/${row.slug}/dashboard`}
                        className="text-cream hover:text-gold-300"
                      >
                        {row.name}
                      </Link>
                    </td>
                    <td className="py-3 pr-4 text-muted">{TYPE_LABELS[row.type] ?? row.type}</td>
                    <td className="py-3 pr-4 text-muted">{row.role.replace(/_/g, ' ')}</td>
                    <td className="py-3 pr-4 text-cream">{row.applications}</td>
                    <td className="py-3 pr-4 text-cream">
                      {row.releasedDecisions > 0 ? (
                        <Badge>{row.releasedDecisions}</Badge>
                      ) : (
                        <span className="text-muted">0</span>
                      )}
                    </td>
                    <td className="py-3 text-cream">{row.programmes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <FormSection
            title="What this page counts"
            description="Each figure is a count of rows in your organisation's own records."
          >
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
              <li>Applications: applications submitted by this organisation’s members.</li>
              <li>
                Decisions released: provider decisions the provider chose to show the applicant. A
                recorded but unreleased decision is not counted.
              </li>
              <li>Programmes owned: programmes this organisation publishes as a provider.</li>
            </ul>
          </FormSection>
        </>
      )}
    </div>
  );
}

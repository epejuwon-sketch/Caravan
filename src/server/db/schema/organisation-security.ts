import { sql } from 'drizzle-orm';
import { boolean, check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { organisations, users } from './identity';

/**
 * An organisation's own security preferences.
 *
 * Nothing here can widen what a member may see: the platform decides the
 * maximum, and these settings only choose a narrower option inside it. There is
 * no column for a policy, a threshold, a rule or a channel — an organisation
 * cannot switch off a platform control, and it cannot configure delivery.
 */
export const organisationSecuritySettings = pgTable(
  'organisation_security_settings',
  {
    organisationId: uuid('organisation_id')
      .primaryKey()
      .references(() => organisations.id, { onDelete: 'cascade' }),
    /** Must be an active member of this organisation; checked in the service. */
    contactUserId: uuid('contact_user_id').references(() => users.id, { onDelete: 'set null' }),
    /** In-app notification to the contact when a finding names this organisation. */
    notifyNewFindings: boolean('notify_new_findings').notNull().default(true),
    /**
     * What ordinary members may read in the console. `summary` hides finding
     * explanations and case detail from members while owners and administrators
     * keep the full record. Only these two values exist, and neither can expose
     * anything the platform withholds.
     */
    memberDetail: text('member_detail').notNull().default('summary'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedByUserId: uuid('updated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
  },
  (t) => [
    index('organisation_security_settings_contact_idx').on(t.contactUserId),
    check(
      'organisation_security_settings_member_detail',
      sql`${t.memberDetail} in ('summary', 'detailed')`,
    ),
  ],
);

export type OrganisationSecuritySettingsRow = typeof organisationSecuritySettings.$inferSelect;

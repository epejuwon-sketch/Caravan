import type { SecurityAlertPriority } from '@/server/db/schema/enums';
import type { NotificationChannel } from './contract';

/**
 * The message a person receives outside CARAVAN.
 *
 * This module takes no finding, no evidence and no subject, so a private note,
 * an IP address, a document or the identity of the person under investigation
 * cannot reach an external channel even by accident. Everything here is a
 * reference, a priority and a link back into the authenticated console.
 *
 * The link grants nothing: opening it requires a session and the security read
 * permission, and a forwarded message therefore hands over no access.
 */
export type AlertNotificationFacts = {
  alertId: string;
  reference: string;
  priority: SecurityAlertPriority;
  level: string;
  category: string;
  raisedAt: Date;
};

export type BuiltMessage = { subject: string; body: string; linkUrl: string };

const PRIORITY_WORD: Record<SecurityAlertPriority, string> = {
  low: 'Low',
  normal: 'Normal',
  high: 'High',
  urgent: 'Urgent',
};

export function alertLink(appUrl: string, alertId: string): string {
  return `${appUrl.replace(/\/+$/, '')}/admin/security/alerts/${alertId}`;
}

export function buildAlertMessage(
  channel: NotificationChannel,
  facts: AlertNotificationFacts,
  appUrl: string,
): BuiltMessage {
  const linkUrl = alertLink(appUrl, facts.alertId);
  const subject = `Security alert ${facts.reference} (${PRIORITY_WORD[facts.priority]} priority)`;
  const raised = facts.raisedAt.toISOString().replace('T', ' ').slice(0, 16);

  if (channel === 'sms') {
    // One segment where possible. No subject line exists in SMS, so the
    // reference and priority lead, and the link follows.
    return {
      subject,
      body: `CARAVAN ${facts.reference} ${PRIORITY_WORD[facts.priority]} priority security alert. Sign in to review: ${linkUrl}`,
      linkUrl,
    };
  }

  if (channel === 'pager') {
    return {
      subject: `${subject} — acknowledgement required`,
      body: `${subject}. Raised ${raised} UTC. Open ${linkUrl} to acknowledge in CARAVAN; acknowledging in the pager does not close the alert.`,
      linkUrl,
    };
  }

  return {
    subject,
    body: [
      `CARAVAN security alert ${facts.reference}`,
      '',
      `Priority: ${PRIORITY_WORD[facts.priority]}`,
      `Level: ${facts.level}`,
      `Category: ${facts.category}`,
      `Raised: ${raised} UTC`,
      '',
      `Open the alert (sign-in and security permission required): ${linkUrl}`,
      '',
      'You are receiving this because you are on the CARAVAN security on-call roster.',
      'Evidence and investigation notes are only visible inside CARAVAN.',
    ].join('\n'),
    linkUrl,
  };
}

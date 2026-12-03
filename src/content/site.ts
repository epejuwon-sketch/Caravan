/**
 * Site-level constants. Only confirmed facts belong here: nothing about
 * customers, offices, partnerships or coverage that has not been verified.
 */
export const SITE = {
  name: "CARAVAN",
  legalName: "CARAVAN",
  tagline: "Funding opportunities, verified first.",
  description:
    "CARAVAN helps individuals and organisations discover, assess and prepare for legitimate funding opportunities, starting with Nigeria.",
  locale: "en_NG",
  primaryMarket: "Nigeria",
  expansionMarkets: ["United Kingdom"],
  stageLabel: "Foundation build",
} as const;

export const ACCOUNT_STATUS = {
  available: true,
  label: "Accounts",
  note: "Sign-in works. New accounts need a verification email, and transactional email delivery is not configured in this build yet.",
} as const;

export const CONTACT_DELIVERY = {
  available: false,
  note: "Message delivery is not connected in this build. The form validates your message and tells you plainly that nothing was sent or stored.",
} as const;

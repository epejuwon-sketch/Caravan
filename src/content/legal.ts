export interface LegalSection {
  readonly id: string;
  readonly heading: string;
  readonly paragraphs: readonly string[];
  readonly bullets?: readonly string[];
}

export interface LegalDocument {
  readonly slug: "privacy" | "terms" | "cookies";
  readonly title: string;
  readonly summary: string;
  readonly draftDate: string;
  readonly sections: readonly LegalSection[];
}

const REVIEW_NOTICE =
  "This is a preliminary draft prepared to describe the intended service. It has not been reviewed or approved by a qualified lawyer, and it is not legal advice. It must be reviewed against Nigerian law (including the Nigeria Data Protection Act 2023) and, where UK processing or UK users are involved, UK GDPR and the Data Protection Act 2018 before any launch.";

export const PRIVACY: LegalDocument = {
  slug: "privacy",
  title: "Privacy notice",
  summary:
    "What CARAVAN processes today, why, and what is deliberately not enabled yet. Preliminary draft.",
  draftDate: "2026-12-05",
  sections: [
    {
      id: "status",
      heading: "Status of this notice",
      paragraphs: [
        "CARAVAN is in a foundation build. Accounts, applicant profiles, eligibility checks, readiness assessments and application preparation are available. Document uploads, payments, email delivery and analytics are not enabled in this build. This notice describes what is processed today and marks what is not yet switched on.",
        REVIEW_NOTICE,
      ],
    },
    {
      id: "who-we-are",
      heading: "Who is responsible",
      paragraphs: [
        "CARAVAN is the working name of the funding and opportunities platform described on this website. The operating entity, registered address and data protection contact have not yet been published, and this notice does not invent them. They will be added, with a named data protection contact, before any personal data is collected at scale.",
      ],
    },
    {
      id: "today",
      heading: "What is processed today",
      paragraphs: [
        "Browsing the public catalogue does not require an account and does not identify you. The application sets no analytics, advertising or preference cookies.",
        "Server logs record technical request data needed to operate and secure the service: the request path, response status, timing and a randomly generated request identifier. Logs are written in structured form and sensitive values are redacted before they are written.",
      ],
      bullets: [
        "If you create an account, we store your email address, display name, preferred language, country and timezone, a password hash (never the password), your email verification state and your session records.",
        "If you save an applicant profile or an eligibility profile, we store the answers you give, including free text, so the platform can match you to opportunities and assess readiness.",
        "If you prepare an application, we store your responses, budget figures, notes and tasks, and a history of status changes.",
        "Reviewer and administrator actions are recorded in an append-only audit trail with the acting user, the action, the reason and the time.",
        "Contact form messages are validated on the server but are not delivered or stored while email delivery is not configured.",
        "Document uploads are not available. No identity documents or financial documents can be uploaded in this build.",
        "Payments are not available. No card or bank details are collected or stored by CARAVAN.",
      ],
    },
    {
      id: "not-enabled",
      heading: "What is not enabled yet",
      paragraphs: [
        "Document storage, email delivery, payment processing, multi-factor authentication delivery, analytics and scheduled background work are not configured in this build. Each will be described here, with the processor named, before it is switched on.",
      ],
    },
    {
      id: "lawful-basis",
      heading: "Lawful bases",
      paragraphs: [
        "Where the Nigeria Data Protection Act 2023 applies, we rely on the performance of a contract for the account and application features, consent for optional profile and eligibility answers, compliance with a legal obligation for financial and audit records, and legitimate interests for security and abuse prevention. Where UK GDPR applies, the equivalent lawful basis applies to each activity.",
      ],
    },
    {
      id: "rights",
      heading: "Your rights",
      paragraphs: [
        "Subject to applicable law, you may have the right to be informed, to access your data, to correct it, to request erasure, to restrict or object to processing, to data portability and to withdraw consent.",
        "Self-service export and deletion are not available yet. Requests are handled by the operator, who verifies that you control the account before releasing or deleting anything. Financial records that support a funding decision and the audit trail may be retained where the law requires it, and we will tell you what was kept and why.",
        "You also have the right to complain to a supervisory authority: in Nigeria, the Nigeria Data Protection Commission; in the United Kingdom, the Information Commissioner's Office.",
      ],
    },
    {
      id: "retention",
      heading: "Retention",
      paragraphs: [
        "Expired sign-in tokens and expired sessions are deleted automatically. Applications, awards, invoices and the audit trail are protected from scheduled deletion because they support funding decisions or legal obligations; they are removed only through an approved erasure request.",
        "Profile and eligibility answers are kept until you delete them or ask us to. Document retention cannot be set until document storage exists.",
      ],
    },
    {
      id: "sharing",
      heading: "Sharing and processors",
      paragraphs: [
        "CARAVAN does not sell personal data. No hosting, database, email, storage or payment processor is engaged in this build, so no personal data is transferred to a third party. When a processor is engaged, its name, location and the transfer safeguard used will be published here before it starts processing.",
        "An organisation member can see the records of their own organisation and not another organisation's. A reviewer can see an application only through the review workflow, and every review action is recorded.",
      ],
    },
    {
      id: "security",
      heading: "Security",
      paragraphs: [
        "The build applies security headers, a strict content security policy, request identifiers, redacted logging, hashed passwords, hashed session and invitation tokens, and least-privilege database access. Access to another account's records is refused at the data layer, not only in the interface.",
      ],
    },
    {
      id: "children",
      heading: "Children",
      paragraphs: [
        "The service is intended for adults and organisations. It is not directed at children, and an account is not offered to anyone under 18.",
      ],
    },
    {
      id: "changes",
      heading: "Changes",
      paragraphs: [
        "This notice will change as features ship. Material changes will be dated and, where appropriate, announced on the website before they take effect.",
      ],
    },
  ],
};

export const TERMS: LegalDocument = {
  slug: "terms",
  title: "Terms of use",
  summary:
    "The basis on which you may use CARAVAN, and the limits of what it provides. Preliminary draft.",
  draftDate: "2026-12-05",
  sections: [
    {
      id: "status",
      heading: "Status of these terms",
      paragraphs: [
        "These terms describe the intended basis for using CARAVAN. The service is in a foundation build and many described features do not exist yet. Nothing here should be read as a description of a working funding service.",
        REVIEW_NOTICE,
      ],
    },
    {
      id: "what-caravan-is",
      heading: "What CARAVAN is and is not",
      paragraphs: [
        "CARAVAN is an information and organisation platform. It helps people and organisations find funding opportunities, understand requirements and prepare applications.",
        "CARAVAN is not a funder, grant-maker, investor, lender, broker, financial adviser or legal adviser. It does not award funding, make eligibility decisions on a funder's behalf, submit applications for you, or guarantee that any application will succeed.",
      ],
    },
    {
      id: "information",
      heading: "Opportunity information",
      paragraphs: [
        "Opportunity records are intended to be based on the funder's own published information, with a source link, a last-checked date and a verification status. Funding programmes change without notice. Always confirm details on the funder's official page before you rely on them or spend money preparing an application.",
        "Where a record has not completed human verification, it will not be presented as verified. Automated discovery alone never verifies an opportunity.",
      ],
    },
    {
      id: "acceptable-use",
      heading: "Acceptable use",
      paragraphs: [
        "You may use the public website for lawful purposes. You must not attempt to gain unauthorised access, interfere with the service, scrape at a rate that degrades it, submit malicious content, or misrepresent your identity or organisation.",
      ],
      bullets: [
        "Do not use the contact form for spam, unlawful content or confidential information.",
        "Do not present CARAVAN output as a funder's decision or as professional advice.",
        "Do not resell or misrepresent opportunity records as your own verified data.",
      ],
    },
    {
      id: "accounts",
      heading: "Accounts, applications and documents",
      paragraphs: [
        "You must be 18 or over to create an account, and registration asks you to confirm it. Accounts, organisation profiles, applicant profiles, eligibility checks, readiness assessments and application tracking are available. Document records can be listed but file upload is not enabled in this build.",
        "You are responsible for keeping your password and any second factor secure, and for the accuracy of the information you enter. You can download a copy of your data and erase your account from the account area; erasure is refused where an application, a document record or an organisation you own depends on the account, and those requests go to the operator.",
      ],
    },
    {
      id: "payments",
      heading: "Subscriptions and payments",
      paragraphs: [
        "No subscription or payment is active. No price is being charged. Any future paid plan will be presented with its price, currency, billing period, renewal and cancellation terms before purchase, and no charge will be taken without your explicit action.",
      ],
    },
    {
      id: "ip",
      heading: "Intellectual property",
      paragraphs: [
        "The CARAVAN name, interface and original content are protected by applicable law. Funder names, logos and programme descriptions remain the property of their owners and are referenced only to identify an opportunity, never to imply endorsement or partnership.",
      ],
    },
    {
      id: "liability",
      heading: "Disclaimers and liability",
      paragraphs: [
        "The service is provided on an 'as is' basis during the foundation build. To the extent permitted by law, CARAVAN excludes liability for indirect or consequential loss arising from reliance on opportunity information, and does not exclude liability that cannot lawfully be excluded.",
        "Nothing on this website is financial, legal, tax or immigration advice.",
      ],
    },
    {
      id: "law",
      heading: "Governing law",
      paragraphs: [
        "These terms are intended to be governed by the laws of the Federal Republic of Nigeria, with disputes subject to the jurisdiction of Nigerian courts, subject to any mandatory consumer protections that apply where you live. This choice requires legal confirmation before launch.",
      ],
    },
    {
      id: "changes",
      heading: "Changes",
      paragraphs: [
        "These terms will be updated as the service develops. The draft date above records the current version.",
      ],
    },
  ],
};

export const COOKIES: LegalDocument = {
  slug: "cookies",
  title: "Cookie notice",
  summary:
    "The cookies CARAVAN uses today (none for tracking) and what is planned. Preliminary draft.",
  draftDate: "2026-12-05",
  sections: [
    {
      id: "what",
      heading: "What cookies are",
      paragraphs: [
        "Cookies are small files stored by your browser. They can keep you signed in, remember preferences, or support measurement and advertising. Similar technologies include local storage and pixels.",
      ],
    },
    {
      id: "today",
      heading: "What this build uses",
      paragraphs: [
        "This build sets no analytics, advertising or preference cookies. Browsing the public website does not require a cookie. Signed-in users receive one strictly necessary session cookie that keeps them signed in; it is HTTP-only, SameSite=Lax and marked Secure over HTTPS. No consent banner is shown because nothing beyond that essential cookie is set.",
      ],
    },
    {
      id: "essential",
      heading: "Essential cookies",
      paragraphs: [
        "The session cookie is required to keep you signed in and, together with an origin check on account endpoints, to protect against cross-site request forgery. Essential cookies do not require consent where they are necessary to provide the service you requested.",
      ],
    },
    {
      id: "analytics",
      heading: "Analytics (planned, consent-gated)",
      paragraphs: [
        "Any analytics or measurement will be consent-gated, minimal and documented here before it is enabled. No third-party advertising or cross-site tracking is planned.",
      ],
    },
    {
      id: "control",
      heading: "Managing cookies",
      paragraphs: [
        "You can block or delete cookies in your browser settings. Blocking the session cookie prevents sign-in and ends any signed-in session.",
      ],
    },
    {
      id: "review",
      heading: "Legal review",
      paragraphs: [REVIEW_NOTICE],
    },
  ],
};

export const LEGAL_DOCUMENTS: readonly LegalDocument[] = [PRIVACY, TERMS, COOKIES];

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
    "What CARAVAN processes, why, and what changes when accounts launch. Preliminary draft.",
  draftDate: "2026-12-03",
  sections: [
    {
      id: "status",
      heading: "Status of this notice",
      paragraphs: [
        "CARAVAN is in a foundation build. There are no user accounts, no opportunity applications, no document uploads and no payments. This notice describes both what happens today and what is intended when those features ship.",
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
        "Browsing this website does not create an account and does not require you to identify yourself. The application does not set analytics, advertising or preference cookies.",
        "Server logs record technical request data needed to operate and secure the service: the request path, response status, timing and a randomly generated request identifier. Logs are written in structured form and sensitive values are redacted before they are written.",
      ],
      bullets: [
        "The contact form validates your name, email address, subject and message on the server.",
        "Message delivery is not connected in this build, so messages are not transmitted to CARAVAN and are not stored in a database.",
        "Do not send confidential information, identity documents or financial details through the contact form.",
      ],
    },
    {
      id: "planned",
      heading: "What will be processed when accounts launch",
      paragraphs: [
        "When the identity stage ships, CARAVAN will process account details (name, email address, authentication data), organisation profiles, saved opportunities, application checklists and, if you choose to upload them, application documents. Each category will be described here before it is collected.",
      ],
    },
    {
      id: "lawful-basis",
      heading: "Lawful bases",
      paragraphs: [
        "Where the Nigeria Data Protection Act 2023 applies, processing will rely on consent, the performance of a contract, compliance with a legal obligation, or legitimate interests, depending on the activity. Where UK GDPR applies, the equivalent lawful basis will be recorded for each processing activity.",
      ],
    },
    {
      id: "rights",
      heading: "Your rights",
      paragraphs: [
        "Subject to applicable law, you may have the right to be informed, to access your data, to correct it, to request erasure, to restrict or object to processing, to data portability and to withdraw consent. Requests will be handled through the contact channel once it is operational.",
        "You also have the right to complain to a supervisory authority: in Nigeria, the Nigeria Data Protection Commission; in the United Kingdom, the Information Commissioner's Office.",
      ],
    },
    {
      id: "retention",
      heading: "Retention",
      paragraphs: [
        "Technical logs are retained for a short operational window and then deleted. No contact messages are retained today because none are delivered. Retention periods for account data and documents will be defined and published before those features collect anything.",
      ],
    },
    {
      id: "sharing",
      heading: "Sharing and processors",
      paragraphs: [
        "CARAVAN does not sell personal data. Hosting, database, email and payment providers will act as processors under written terms. Their names and locations will be published here when they are selected, together with the transfer safeguards used for any international transfer.",
      ],
    },
    {
      id: "security",
      heading: "Security",
      paragraphs: [
        "The foundation build already applies security headers, a strict content security policy, request identifiers, redacted logging and least-privilege database access. Applicant documents are designed for private storage, per-tenant access control and malware screening. No upload path exists yet.",
      ],
    },
    {
      id: "children",
      heading: "Children",
      paragraphs: [
        "The service is intended for adults and organisations. It is not directed at children, and no account will be offered to anyone under 18 without an appropriate lawful basis and safeguards.",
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
  draftDate: "2026-12-03",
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
        "Accounts, organisation profiles, application tracking and document upload are not available. When they become available, additional terms covering acceptable use, document handling and security responsibilities will apply.",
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
  draftDate: "2026-12-03",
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
        "This build sets no analytics, advertising or preference cookies. Browsing the public website does not require a cookie, and no consent banner is shown because there is nothing to consent to.",
      ],
    },
    {
      id: "essential",
      heading: "Essential cookies (when accounts launch)",
      paragraphs: [
        "When authentication ships, a strictly necessary session cookie will be required to keep you signed in and to protect against cross-site request forgery. Essential cookies do not require consent where they are necessary to provide the service you requested.",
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
        "You can block or delete cookies in your browser settings. Blocking essential cookies will prevent sign-in once accounts exist, but has no effect on this build.",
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

export interface FaqItem {
  readonly question: string;
  readonly answer: string;
}

export const HOME_FAQS: readonly FaqItem[] = [
  {
    question: "Is CARAVAN a funder?",
    answer:
      "No. CARAVAN does not award grants, invest, lend or make funding decisions. It organises information about opportunities published by funders so that applicants can find them, check eligibility and prepare properly.",
  },
  {
    question: "Does CARAVAN guarantee funding or application success?",
    answer:
      "No. No platform can guarantee funding. Eligibility, selection and award decisions belong entirely to the funder. CARAVAN aims to reduce wasted effort by showing requirements, deadlines and source evidence clearly.",
  },
  {
    question: "How do you decide an opportunity is verified?",
    answer:
      "Every opportunity must pass a human review against stored source evidence before it can be published: the official source URL, the funding structure, eligibility, dates and required documents. Automated discovery can only create a lead, never a verified listing.",
  },
  {
    question: "Are there opportunities on CARAVAN right now?",
    answer:
      "Not yet. The opportunity catalogue is not live in this build, so the Opportunities page shows an honest empty state. Publishing begins only after the verification workflow ships.",
  },
  {
    question: "Which countries do you cover?",
    answer:
      "Nigeria is the first market. Coverage will begin with Nigerian opportunities and expand deliberately. The United Kingdom is the planned first international market, but UK coverage is not live and no availability date is claimed.",
  },
  {
    question: "Can I apply through CARAVAN?",
    answer:
      "Not yet. Applications, document uploads and tracking are planned but not implemented. When they ship, applications will still be submitted to the funder through the funder's own process.",
  },
  {
    question: "Is CARAVAN free?",
    answer:
      "The public information and discovery experience is intended to remain useful without payment. Paid plans are planned for advanced features, but no billing is live and no price is being charged today.",
  },
  {
    question: "How do I report a problem or ask a question?",
    answer:
      "Use the contact form. In this build the form validates your message but cannot deliver it yet, and it says so plainly instead of pretending to send. Delivery is connected before launch.",
  },
];

export const HOW_IT_WORKS_FAQS: readonly FaqItem[] = [
  {
    question: "What is available today?",
    answer:
      "This public website, the opportunity category structure, the applicant pathways and an honest status page. Accounts, the opportunity catalogue, applications and payments are not implemented.",
  },
  {
    question: "What happens when I check eligibility?",
    answer:
      "Eligibility checks are planned as deterministic rules with a stated reason for each result. They will never be generated guesses, and they are guidance rather than a funder decision.",
  },
  {
    question: "Will you store my documents?",
    answer:
      "Document storage is planned with private, tenant-scoped access and malware screening. It is not implemented, and no upload path exists today.",
  },
  {
    question: "What does 'source evidence' mean?",
    answer:
      "A stored snapshot of the funder's own page, with the date it was checked and a content fingerprint, so a reviewer and later a user can see what the listing was based on.",
  },
];

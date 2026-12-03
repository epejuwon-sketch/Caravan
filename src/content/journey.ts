export interface JourneyStep {
  readonly number: number;
  readonly title: string;
  readonly description: string;
  readonly status: "available" | "planned";
  readonly statusNote: string;
}

export const JOURNEY_STEPS: readonly JourneyStep[] = [
  {
    number: 1,
    title: "Identify the applicant type",
    description:
      "Choose the pathway that matches you or your organisation: individual, founder, SME, nonprofit, hospital, school or larger institution. The pathway sets the questions that follow.",
    status: "available",
    statusNote: "Available today on the Who we serve pages.",
  },
  {
    number: 2,
    title: "Discover relevant opportunities",
    description:
      "Filter by category, sector, geography and applicant type. Results come from a catalogue in which every record names its funder and its official source.",
    status: "planned",
    statusNote: "The catalogue ships with the opportunity registry stage.",
  },
  {
    number: 3,
    title: "Review eligibility requirements",
    description:
      "See the stated criteria in one place, with a reason for each pass or fail rather than a single confidence score.",
    status: "planned",
    statusNote: "Eligibility rules are deterministic and ship after the catalogue.",
  },
  {
    number: 4,
    title: "Check the source and the deadline",
    description:
      "Open the funder's own page, confirm the funding structure and see when the record was last checked.",
    status: "planned",
    statusNote: "Source snapshots and last-checked dates arrive with verification.",
  },
  {
    number: 5,
    title: "Prepare required documents",
    description:
      "Work from the funder's document list so nothing is discovered at the last minute: registration, accounts, governance evidence, budgets.",
    status: "planned",
    statusNote: "Document checklists arrive with application readiness.",
  },
  {
    number: 6,
    title: "Organise application readiness",
    description:
      "Track what is ready, what is missing and what needs a decision before the closing date.",
    status: "planned",
    statusNote: "Readiness tracking arrives with accounts.",
  },
  {
    number: 7,
    title: "Track the application process",
    description:
      "Keep deadlines, submitted versions and follow-ups in one place, while applying through the funder's own channel.",
    status: "planned",
    statusNote: "Application tracking arrives after accounts and applications.",
  },
];

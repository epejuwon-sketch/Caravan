export interface FundingCategory {
  readonly slug: string;
  readonly name: string;
  readonly summary: string;
  readonly suits: string;
  readonly typicalSupport: readonly string[];
}

/**
 * Category vocabulary for the opportunity catalogue. Descriptions explain what
 * the category means; they are not listings and contain no funder names,
 * amounts or deadlines.
 */
export const FUNDING_CATEGORIES: readonly FundingCategory[] = [
  {
    slug: "grants",
    name: "Grants",
    summary:
      "Non-repayable funding awarded against a defined purpose, budget and reporting obligation.",
    suits:
      "Individuals, nonprofits, institutions and businesses with a specific project or need.",
    typicalSupport: ["Project costs", "Capital items", "Capacity building"],
  },
  {
    slug: "startup-funding",
    name: "Startup funding",
    summary:
      "Pre-seed and seed capital, often paired with mentorship or acceleration, with terms that should be read carefully.",
    suits: "Early-stage founders and small teams with a product or pilot.",
    typicalSupport: [
      "Equity investment",
      "Convertible instruments",
      "Non-dilutive startup grants",
    ],
  },
  {
    slug: "sme-funding",
    name: "SME funding",
    summary:
      "Growth and working capital for small and medium businesses, including loans, matching funds and credit guarantees.",
    suits: "Registered SMEs and established companies with trading history.",
    typicalSupport: ["Working capital", "Equipment finance", "Matching funds"],
  },
  {
    slug: "business-support",
    name: "Business support",
    summary:
      "Non-cash support such as advisory services, incubation, market access, certification and training.",
    suits: "Businesses and social enterprises that need capability rather than capital.",
    typicalSupport: [
      "Mentorship",
      "Market access",
      "Certification and compliance support",
    ],
  },
  {
    slug: "ngo-funding",
    name: "NGO and nonprofit funding",
    summary:
      "Programme, core and capacity grants for registered civil-society organisations.",
    suits: "Charities, NGOs, community organisations and social enterprises.",
    typicalSupport: ["Programme grants", "Core support", "Consortium funding"],
  },
  {
    slug: "healthcare-funding",
    name: "Healthcare funding",
    summary:
      "Funding for health facilities, public-health programmes, equipment and service delivery.",
    suits: "Hospitals, clinics, laboratories and public-health organisations.",
    typicalSupport: ["Equipment", "Infrastructure", "Service-delivery programmes"],
  },
  {
    slug: "education-funding",
    name: "Education funding",
    summary:
      "Support for schools, colleges, universities and training providers, including infrastructure and access programmes.",
    suits: "Educational institutions and education-focused nonprofits.",
    typicalSupport: ["Infrastructure", "Teacher development", "Scholarships"],
  },
  {
    slug: "research-funding",
    name: "Research funding",
    summary:
      "Grants for research projects, often with institutional sponsorship and reporting requirements.",
    suits: "Researchers, universities, hospitals and research institutes.",
    typicalSupport: ["Research costs", "Fieldwork", "Publication and dissemination"],
  },
  {
    slug: "competitions",
    name: "Competitions",
    summary:
      "Prize-based programmes with published rules, judging criteria and a fixed award structure.",
    suits: "Individuals, startups and organisations with a competitive idea or product.",
    typicalSupport: ["Cash prizes", "In-kind support", "Visibility and networks"],
  },
  {
    slug: "accelerators",
    name: "Accelerators",
    summary:
      "Time-bound programmes combining capital, mentorship and structured support, usually in exchange for equity or a fee.",
    suits: "Startups and founders ready to scale quickly.",
    typicalSupport: ["Seed capital", "Mentorship", "Demo-day access"],
  },
  {
    slug: "fellowships",
    name: "Fellowships",
    summary:
      "Structured programmes for individuals, combining funding, mentorship and a cohort experience.",
    suits: "Professionals, researchers, creatives and community leaders.",
    typicalSupport: ["Stipends", "Mentorship", "Leadership development"],
  },
  {
    slug: "technical-assistance",
    name: "Technical assistance",
    summary:
      "Expert advice, consultancy and capacity support delivered instead of, or alongside, cash.",
    suits: "Organisations that need specialist capability rather than capital.",
    typicalSupport: ["Advisory support", "Systems and process design", "Mentoring"],
  },
  {
    slug: "training",
    name: "Training",
    summary:
      "Structured training, skills and professional development programmes, usually cohort-based.",
    suits: "Individuals and teams building specific capabilities.",
    typicalSupport: ["Course places", "Certification", "Coaching"],
  },
  {
    slug: "equipment-support",
    name: "Equipment support",
    summary:
      "Donated or subsidised equipment, tools and infrastructure rather than a cash award.",
    suits: "Hospitals, schools, laboratories and businesses needing physical assets.",
    typicalSupport: ["Medical equipment", "Laboratory instruments", "Machinery"],
  },
];

export function findFundingCategory(slug: string): FundingCategory | undefined {
  return FUNDING_CATEGORIES.find((entry) => entry.slug === slug);
}

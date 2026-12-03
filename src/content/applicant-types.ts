export interface ApplicantType {
  readonly slug: string;
  readonly route: string;
  readonly navLabel: string;
  readonly title: string;
  readonly eyebrow: string;
  readonly summary: string;
  readonly needs: readonly string[];
  readonly caravansRole: readonly string[];
  readonly categories: readonly string[];
  readonly caveat: string;
}

/**
 * Applicant pathways. These describe intended experience and the funding needs
 * of each group; they do not claim a working matching engine.
 */
export const APPLICANT_TYPES: readonly ApplicantType[] = [
  {
    slug: "individuals",
    route: "/for-individuals",
    navLabel: "Individuals",
    title: "Funding pathways for individuals",
    eyebrow: "For individuals",
    summary:
      "Students, researchers, creatives, community leaders and professionals looking for grants, fellowships, scholarships and competition prizes.",
    needs: [
      "Study, research and professional development support",
      "Fellowships and leadership programmes with clear eligibility rules",
      "Creative, cultural and community grants",
      "Competitions where the prize, rules and deadlines are published",
    ],
    caravansRole: [
      "One structured record per opportunity: funder, amount or funding structure, eligibility, documents and closing date",
      "Plain-language eligibility checks with the reason for every pass or fail",
      "A readiness checklist so you know what to prepare before a deadline",
      "A personal tracker once accounts and applications ship",
    ],
    categories: ["grants", "fellowships", "competitions", "research-funding"],
    caveat:
      "CARAVAN does not award funding, assess applications on a funder's behalf, or guarantee that you are eligible.",
  },
  {
    slug: "startups",
    route: "/for-startups",
    navLabel: "Startups and founders",
    title: "Funding pathways for startups and founders",
    eyebrow: "For entrepreneurs and founders",
    summary:
      "Early-stage founders and small teams looking for pre-seed and seed capital, accelerators, incubators and founder support programmes.",
    needs: [
      "Pre-seed and seed funding with transparent terms",
      "Accelerators and incubators that state equity, stipend and duration up front",
      "Non-dilutive grants and competition prizes",
      "Technical assistance, mentorship and market-access programmes",
    ],
    caravansRole: [
      "Opportunity records that separate grant funding from equity investment and debt",
      "Eligibility rules for stage, sector, revenue and incorporation status",
      "Deadline and document tracking across several applications",
      "Clear provenance so you can check the funder's own page before applying",
    ],
    categories: ["startup-funding", "accelerators", "competitions", "grants"],
    caveat:
      "CARAVAN does not invest, broker introductions to investors, or guarantee acceptance into any programme.",
  },
  {
    slug: "businesses",
    route: "/for-businesses",
    navLabel: "Businesses and SMEs",
    title: "Funding pathways for businesses and SMEs",
    eyebrow: "For SMEs and established companies",
    summary:
      "Small and medium businesses, including established companies, seeking growth capital, working capital support, export programmes and business development grants.",
    needs: [
      "Growth and working capital with clear repayment or matching terms",
      "Sector programmes for agriculture, manufacturing, trade and services",
      "Export readiness and market-entry support",
      "Business development services, certification and equipment grants",
    ],
    caravansRole: [
      "Funding structure stated plainly: grant, loan, matching fund, guarantee or prize",
      "Eligibility by turnover, employee count, sector and registration",
      "Document requirements such as CAC records, accounts and tax documents",
      "A readiness view so gaps are visible before an application window closes",
    ],
    categories: ["sme-funding", "business-support", "grants", "competitions"],
    caveat:
      "CARAVAN does not lend money, arrange credit, or guarantee that a business meets a funder's criteria.",
  },
  {
    slug: "ngos",
    route: "/for-ngos",
    navLabel: "NGOs and charities",
    title: "Funding pathways for NGOs and charities",
    eyebrow: "For civil society",
    summary:
      "Registered nonprofits, charities, community organisations and social enterprises seeking programme grants, institutional support and capacity-building funding.",
    needs: [
      "Programme and project grants aligned to a funder's priorities",
      "Core, institutional and capacity-building support",
      "Co-funding and consortium opportunities",
      "Emergency and humanitarian response funding",
    ],
    caravansRole: [
      "Opportunity records that capture thematic focus, geography and applicant type",
      "Eligibility rules for registration, audit history and safeguarding policy",
      "Document checklists for proposals, budgets and governance evidence",
      "Source evidence and last-checked dates so due diligence starts from facts",
    ],
    categories: ["ngo-funding", "grants", "business-support"],
    caveat:
      "CARAVAN does not vet charities, act as a fiscal sponsor, or guarantee that an organisation qualifies.",
  },
  {
    slug: "healthcare",
    route: "/for-healthcare",
    navLabel: "Healthcare",
    title: "Funding pathways for hospitals and healthcare organisations",
    eyebrow: "For healthcare",
    summary:
      "Hospitals, clinics, primary-care networks, laboratories and public-health organisations seeking equipment, infrastructure, research and service-delivery funding.",
    needs: [
      "Equipment, infrastructure and capital projects",
      "Public-health programme and service-delivery grants",
      "Clinical and health-services research funding",
      "Workforce training and quality-improvement support",
    ],
    caravansRole: [
      "Opportunity records that state whether the funder supports capital, programme or research costs",
      "Eligibility by facility type, ownership, accreditation and geography",
      "Document checklists for licences, clinical governance and procurement plans",
      "Deadlines and reporting obligations surfaced before you commit",
    ],
    categories: ["healthcare-funding", "grants", "research-funding"],
    caveat:
      "CARAVAN does not provide clinical guidance, procurement services or accreditation advice.",
  },
  {
    slug: "education",
    route: "/for-education",
    navLabel: "Education",
    title: "Funding pathways for educational institutions",
    eyebrow: "For education",
    summary:
      "Schools, colleges, universities, training providers and education-focused nonprofits seeking infrastructure, curriculum, research and scholarship funding.",
    needs: [
      "Infrastructure, laboratories and learning materials",
      "Teacher training and curriculum development",
      "Research grants and academic partnerships",
      "Scholarship and access programmes",
    ],
    caravansRole: [
      "Opportunity records that separate institutional funding from student scholarships",
      "Eligibility by institution type, accreditation and learner demographics",
      "Document checklists for registration, budgets and outcome reporting",
      "Source evidence so governing bodies can review the original announcement",
    ],
    categories: ["education-funding", "research-funding", "grants", "fellowships"],
    caveat:
      "CARAVAN does not accredit institutions, administer scholarships, or guarantee funding decisions.",
  },
  {
    slug: "organisations",
    route: "/for-organisations",
    navLabel: "Large organisations",
    title: "Funding pathways for large organisations",
    eyebrow: "For larger organisations",
    summary:
      "Established companies, public institutions and multi-site organisations seeking large-scale programme funding, consortia, innovation partnerships and institutional support.",
    needs: [
      "Large programme and infrastructure funding",
      "Consortia and co-funding arrangements",
      "Innovation, research and development partnerships",
      "Institutional and capacity-building support",
    ],
    caravansRole: [
      "Structured records with funding ceilings, match requirements and eligibility detail",
      "Provenance and source snapshots so procurement and legal teams can verify claims",
      "Deadline tracking across complex, multi-stage application processes",
      "A clear separation between published opportunities and unverified leads",
    ],
    categories: ["grants", "research-funding", "business-support", "accelerators"],
    caveat:
      "CARAVAN does not act as a bid manager, consortium lead, or procurement adviser.",
  },
];

export function findApplicantType(slug: string): ApplicantType | undefined {
  return APPLICANT_TYPES.find((entry) => entry.slug === slug);
}

export function getApplicantType(slug: string): ApplicantType {
  const applicant = findApplicantType(slug);
  if (!applicant) throw new Error(`Unknown applicant type: ${slug}`);
  return applicant;
}

import type { ProfileOwnerType } from "@/modules/database/schema";

/**
 * Readiness templates.
 *
 * A template lists what a *kind of applicant* needs to have ready before an
 * application is worth starting. It is deliberately not a scoring rubric: every
 * requirement is either met, missing, not applicable, or waiting for a person
 * to look at a document. A published template is immutable; editing it means
 * publishing a new version, so an old assessment keeps the checklist it was
 * judged against.
 */

export type ReadinessProfileField =
  | "applicantTypeSlug"
  | "countryCode"
  | "regionId"
  | "cityId"
  | "industrySectorSlug"
  | "businessStageSlug"
  | "organisationSize"
  | "educationLevel"
  | "professionalCategory"
  | "yearEstablished"
  | "registrationStatus"
  | "fundingObjectives"
  | "organisationLegalName";

export interface TemplateRequirementDefinition {
  readonly code: string;
  readonly name: string;
  readonly description: string;
  readonly mandatory: boolean;
  /** Satisfied directly by a profile value, when the applicant supplies it there. */
  readonly profileField: ReadinessProfileField | null;
  /** Empty means the requirement applies to every applicant type the template covers. */
  readonly applicantTypes: readonly string[];
  /** A claimed document only counts after a person has looked at it. */
  readonly verificationRequired: boolean;
}

export interface TemplateDefinition {
  readonly slug: string;
  readonly version: number;
  readonly name: string;
  readonly description: string;
  readonly ownerType: ProfileOwnerType;
  readonly applicantTypes: readonly string[];
  readonly requirements: readonly TemplateRequirementDefinition[];
}

const INDIVIDUAL: TemplateDefinition = {
  slug: "individual-general",
  version: 1,
  name: "Individual applicant",
  description:
    "What a person applying in their own name needs before starting most funding applications.",
  ownerType: "individual",
  applicantTypes: [],
  requirements: [
    {
      code: "identity.country",
      name: "Country of residence",
      description:
        "Most programmes are limited to applicants resident in a particular country.",
      mandatory: true,
      profileField: "countryCode",
      applicantTypes: [],
      verificationRequired: false,
    },
    {
      code: "identity.location",
      name: "State or region",
      description:
        "State-level programmes need the applicant's state; national ones often do not.",
      mandatory: false,
      profileField: "regionId",
      applicantTypes: [],
      verificationRequired: false,
    },
    {
      code: "background.experience",
      name: "Professional or field experience",
      description:
        "A short statement of what the applicant has done in the field they are applying in.",
      mandatory: false,
      profileField: "professionalCategory",
      applicantTypes: [],
      verificationRequired: false,
    },
    {
      code: "background.education",
      name: "Education level",
      description:
        "Scholarships and research grants usually state an education requirement.",
      mandatory: false,
      profileField: "educationLevel",
      applicantTypes: ["students", "researchers"],
      verificationRequired: false,
    },
    {
      code: "intent.funding_objectives",
      name: "What the funding is for",
      description:
        "A plain description of the project or study the applicant is seeking funding for.",
      mandatory: true,
      profileField: "fundingObjectives",
      applicantTypes: [],
      verificationRequired: false,
    },
    {
      code: "preparation.proposal",
      name: "Project or study proposal",
      description:
        "A written proposal the applicant can attach or paste into an application.",
      mandatory: false,
      profileField: null,
      applicantTypes: [],
      verificationRequired: false,
    },
    {
      code: "preparation.budget",
      name: "Costed budget",
      description: "A budget that matches the proposal and the funder's cost categories.",
      mandatory: false,
      profileField: null,
      applicantTypes: [],
      verificationRequired: false,
    },
  ],
};

const STARTUP: TemplateDefinition = {
  slug: "startup-early-stage",
  version: 1,
  name: "Startup or early-stage company",
  description:
    "Readiness for accelerators, pre-seed and seed programmes that ask for incorporation and traction evidence.",
  ownerType: "organisation",
  applicantTypes: ["startups", "founders", "entrepreneurs"],
  requirements: [
    {
      code: "organisation.legal_name",
      name: "Registered legal name",
      description:
        "The name the company is registered under, as it appears on its certificate.",
      mandatory: true,
      profileField: "organisationLegalName",
      applicantTypes: [],
      verificationRequired: false,
    },
    {
      code: "organisation.registration_status",
      name: "Registration status",
      description: "Whether the company is registered, and with which authority.",
      mandatory: true,
      profileField: "registrationStatus",
      applicantTypes: [],
      verificationRequired: false,
    },
    {
      code: "organisation.sector",
      name: "Sector",
      description: "The sector the company operates in, which many programmes restrict.",
      mandatory: true,
      profileField: "industrySectorSlug",
      applicantTypes: [],
      verificationRequired: false,
    },
    {
      code: "organisation.age",
      name: "Year established",
      description: "Many programmes cap company age; the year is enough to check that.",
      mandatory: false,
      profileField: "yearEstablished",
      applicantTypes: [],
      verificationRequired: false,
    },
    {
      code: "organisation.size",
      name: "Team size band",
      description: "A band, not a headcount, is what most programmes ask for.",
      mandatory: false,
      profileField: "organisationSize",
      applicantTypes: [],
      verificationRequired: false,
    },
    {
      code: "business.pitch",
      name: "Business description",
      description:
        "A short description of the product, the customer and the problem it solves.",
      mandatory: true,
      profileField: null,
      applicantTypes: [],
      verificationRequired: false,
    },
    {
      code: "documents.registration_certificate",
      name: "Registration certificate",
      description: "The certificate of incorporation or business-name registration.",
      mandatory: true,
      profileField: null,
      applicantTypes: [],
      verificationRequired: true,
    },
    {
      code: "preparation.budget",
      name: "Use-of-funds budget",
      description: "How the money would be spent, with the main cost lines.",
      mandatory: false,
      profileField: null,
      applicantTypes: [],
      verificationRequired: false,
    },
  ],
};

const SME: TemplateDefinition = {
  slug: "sme-finance",
  version: 1,
  name: "Small or medium business",
  description:
    "Readiness for loans, matching grants and business support aimed at established SMEs.",
  ownerType: "organisation",
  applicantTypes: [
    "businesses",
    "micro-businesses",
    "small-businesses",
    "medium-businesses",
  ],
  requirements: [
    {
      code: "organisation.legal_name",
      name: "Registered legal name",
      description: "The name the business is registered under.",
      mandatory: true,
      profileField: "organisationLegalName",
      applicantTypes: [],
      verificationRequired: false,
    },
    {
      code: "organisation.registration_status",
      name: "Registration status",
      description: "Whether the business is registered, and with which authority.",
      mandatory: true,
      profileField: "registrationStatus",
      applicantTypes: [],
      verificationRequired: false,
    },
    {
      code: "organisation.sector",
      name: "Sector",
      description: "The sector the business operates in.",
      mandatory: true,
      profileField: "industrySectorSlug",
      applicantTypes: [],
      verificationRequired: false,
    },
    {
      code: "organisation.age",
      name: "Year established",
      description: "Lenders usually state a minimum trading history.",
      mandatory: true,
      profileField: "yearEstablished",
      applicantTypes: [],
      verificationRequired: false,
    },
    {
      code: "finance.turnover",
      name: "Revenue band",
      description:
        "A revenue band, not audited figures, is enough for most eligibility checks.",
      mandatory: false,
      profileField: null,
      applicantTypes: [],
      verificationRequired: false,
    },
    {
      code: "documents.registration_certificate",
      name: "Registration certificate",
      description: "Certificate of incorporation or business-name registration.",
      mandatory: true,
      profileField: null,
      applicantTypes: [],
      verificationRequired: true,
    },
    {
      code: "documents.tax_clearance",
      name: "Tax clearance",
      description: "A current tax compliance certificate, where the funder asks for one.",
      mandatory: false,
      profileField: null,
      applicantTypes: [],
      verificationRequired: true,
    },
    {
      code: "preparation.budget",
      name: "Costed budget",
      description: "A budget matching the funder's cost categories.",
      mandatory: true,
      profileField: null,
      applicantTypes: [],
      verificationRequired: false,
    },
  ],
};

const NONPROFIT: TemplateDefinition = {
  slug: "nonprofit-programme",
  version: 1,
  name: "NGO or charity",
  description:
    "Readiness for programme grants to non-profit organisations, including governance evidence.",
  ownerType: "organisation",
  applicantTypes: ["ngos"],
  requirements: [
    {
      code: "organisation.legal_name",
      name: "Registered legal name",
      description: "The name the organisation is registered under.",
      mandatory: true,
      profileField: "organisationLegalName",
      applicantTypes: [],
      verificationRequired: false,
    },
    {
      code: "organisation.registration_status",
      name: "Registration status",
      description: "Whether the organisation is registered, and with which authority.",
      mandatory: true,
      profileField: "registrationStatus",
      applicantTypes: [],
      verificationRequired: false,
    },
    {
      code: "organisation.sector",
      name: "Sector or cause",
      description: "The field the organisation works in.",
      mandatory: true,
      profileField: "industrySectorSlug",
      applicantTypes: [],
      verificationRequired: false,
    },
    {
      code: "governance.board",
      name: "Board and constitution",
      description: "A constitution and a board the organisation can describe.",
      mandatory: true,
      profileField: null,
      applicantTypes: [],
      verificationRequired: true,
    },
    {
      code: "documents.registration_certificate",
      name: "Registration certificate",
      description: "CAC or charity-commission registration evidence.",
      mandatory: true,
      profileField: null,
      applicantTypes: [],
      verificationRequired: true,
    },
    {
      code: "preparation.proposal",
      name: "Programme proposal",
      description:
        "A proposal describing the need, the activities and the results expected.",
      mandatory: true,
      profileField: null,
      applicantTypes: [],
      verificationRequired: false,
    },
    {
      code: "preparation.budget",
      name: "Costed budget",
      description: "A budget that matches the proposal.",
      mandatory: true,
      profileField: null,
      applicantTypes: [],
      verificationRequired: false,
    },
  ],
};

const INSTITUTION: TemplateDefinition = {
  slug: "institution-programme",
  version: 1,
  name: "Hospital, university or other institution",
  description:
    "Readiness for institutional grants, where accreditation and governance matter more than company age.",
  ownerType: "organisation",
  applicantTypes: [
    "healthcare",
    "education",
    "organisations",
    "large-companies",
    "researchers",
  ],
  requirements: [
    {
      code: "organisation.legal_name",
      name: "Registered legal name",
      description: "The name the institution is registered under.",
      mandatory: true,
      profileField: "organisationLegalName",
      applicantTypes: [],
      verificationRequired: false,
    },
    {
      code: "organisation.registration_status",
      name: "Registration status",
      description: "Whether the institution is registered, and with which authority.",
      mandatory: true,
      profileField: "registrationStatus",
      applicantTypes: [],
      verificationRequired: false,
    },
    {
      code: "organisation.sector",
      name: "Sector",
      description: "The sector the institution operates in.",
      mandatory: false,
      profileField: "industrySectorSlug",
      applicantTypes: [],
      verificationRequired: false,
    },
    {
      code: "institution.accreditation",
      name: "Accreditation or licence",
      description:
        "The licence or accreditation the funder's rules require for this field.",
      mandatory: false,
      profileField: null,
      applicantTypes: [],
      verificationRequired: true,
    },
    {
      code: "preparation.proposal",
      name: "Programme proposal",
      description:
        "A proposal describing the need, the activities and the results expected.",
      mandatory: true,
      profileField: null,
      applicantTypes: [],
      verificationRequired: false,
    },
    {
      code: "preparation.budget",
      name: "Costed budget",
      description: "A budget that matches the proposal.",
      mandatory: true,
      profileField: null,
      applicantTypes: [],
      verificationRequired: false,
    },
  ],
};

export const READINESS_TEMPLATES: readonly TemplateDefinition[] = [
  INDIVIDUAL,
  STARTUP,
  SME,
  NONPROFIT,
  INSTITUTION,
];

/**
 * The template that covers an applicant. Order matters: the first template
 * whose applicant-type list contains the slug wins, so a startup is judged
 * against startup requirements rather than the general institutional list.
 */
export function templateFor(
  ownerType: ProfileOwnerType,
  applicantTypeSlug: string,
): TemplateDefinition {
  const candidates = READINESS_TEMPLATES.filter(
    (template) => template.ownerType === ownerType,
  );
  return (
    candidates.find((template) => template.applicantTypes.includes(applicantTypeSlug)) ??
    candidates[0]!
  );
}

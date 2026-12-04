import { APPLICANT_TYPES } from "@/content/applicant-types";
import { LEGAL_DOCUMENTS } from "@/content/legal";

export interface PublicPage {
  readonly path: string;
  readonly title: string;
  readonly description: string;
  readonly priority: number;
  readonly changeFrequency: "daily" | "weekly" | "monthly" | "yearly";
}

const CORE_PAGES: readonly PublicPage[] = [
  {
    path: "/",
    title: "CARAVAN — Funding opportunities, verified first",
    description:
      "Discover, assess and prepare for legitimate funding opportunities for individuals, businesses and organisations. Nigeria first, with international expansion planned.",
    priority: 1,
    changeFrequency: "weekly",
  },
  {
    path: "/opportunities",
    title: "Funding opportunities",
    description:
      "Browse funding categories and see verified opportunities as they are published. No opportunity is listed until a human reviewer has checked it against source evidence.",
    priority: 0.9,
    changeFrequency: "daily",
  },
  {
    path: "/pricing",
    title: "Plans and pricing",
    description:
      "Every CARAVAN plan, what each includes, and which prices are on sale. Proposed prices are labelled and cannot be purchased until they are approved.",
    priority: 0.8,
    changeFrequency: "weekly",
  },
  {
    path: "/how-it-works",
    title: "How CARAVAN works",
    description:
      "The intended path from identifying your applicant type to tracking an application, with a clear line between what works today and what is planned.",
    priority: 0.8,
    changeFrequency: "monthly",
  },
  {
    path: "/who-we-serve",
    title: "Who CARAVAN serves",
    description:
      "Funding pathways for individuals, founders, startups, SMEs, NGOs, hospitals, schools and larger organisations.",
    priority: 0.8,
    changeFrequency: "monthly",
  },
  {
    path: "/about",
    title: "About CARAVAN",
    description:
      "Why CARAVAN exists, the problem it addresses and its commitment to source-backed, human-verified opportunity information.",
    priority: 0.7,
    changeFrequency: "monthly",
  },
  {
    path: "/contact",
    title: "Contact CARAVAN",
    description:
      "Ask a question, report a problem with an opportunity record or discuss the platform. Delivery is not connected yet and the form says so.",
    priority: 0.6,
    changeFrequency: "monthly",
  },
];

export function listPublicPages(): readonly PublicPage[] {
  const pathways: PublicPage[] = APPLICANT_TYPES.map((applicant) => ({
    path: applicant.route,
    title: applicant.title,
    description: applicant.summary,
    priority: 0.7,
    changeFrequency: "monthly",
  }));

  const legal: PublicPage[] = LEGAL_DOCUMENTS.map((document) => ({
    path: `/${document.slug}`,
    title: document.title,
    description: document.summary,
    priority: 0.3,
    changeFrequency: "yearly",
  }));

  return [...CORE_PAGES, ...pathways, ...legal];
}

export function getPublicPage(path: string): PublicPage {
  const page = listPublicPages().find((entry) => entry.path === path);
  if (!page) throw new Error(`Unknown public page: ${path}`);
  return page;
}

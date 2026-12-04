export interface NavItem {
  readonly href: string;
  readonly label: string;
  readonly description?: string;
}

export const PRIMARY_NAV: readonly NavItem[] = [
  { href: "/opportunities", label: "Opportunities" },
  { href: "/how-it-works", label: "How it works" },
  { href: "/who-we-serve", label: "Who we serve" },
  { href: "/pricing", label: "Pricing" },
  { href: "/about", label: "About" },
  { href: "/contact", label: "Contact" },
];

export const FOOTER_NAV: readonly { title: string; items: readonly NavItem[] }[] = [
  {
    title: "Platform",
    items: [
      { href: "/opportunities", label: "Opportunities" },
      { href: "/how-it-works", label: "How it works" },
      { href: "/who-we-serve", label: "Who we serve" },
      { href: "/pricing", label: "Plans and pricing" },
      { href: "/about", label: "About CARAVAN" },
    ],
  },
  {
    title: "Applicant pathways",
    items: [
      { href: "/for-individuals", label: "Individuals" },
      { href: "/for-startups", label: "Startups and founders" },
      { href: "/for-businesses", label: "Businesses and SMEs" },
      { href: "/for-ngos", label: "NGOs and charities" },
    ],
  },
  {
    title: "Sectors",
    items: [
      { href: "/for-healthcare", label: "Healthcare" },
      { href: "/for-education", label: "Education" },
      { href: "/for-organisations", label: "Large organisations" },
      { href: "/contact", label: "Contact" },
    ],
  },
  {
    title: "Trust and legal",
    items: [
      { href: "/how-it-works#verification", label: "How verification works" },
      { href: "/status", label: "System status" },
      { href: "/privacy", label: "Privacy" },
      { href: "/terms", label: "Terms" },
      { href: "/cookies", label: "Cookies" },
    ],
  },
];

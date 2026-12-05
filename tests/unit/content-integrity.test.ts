import { describe, expect, it } from "vitest";

import { APPLICANT_TYPES } from "@/content/applicant-types";
import { FUNDING_CATEGORIES } from "@/content/funding-categories";
import { HOME_FAQS, HOW_IT_WORKS_FAQS } from "@/content/faqs";
import { COOKIES, LEGAL_DOCUMENTS, PRIVACY, TERMS } from "@/content/legal";
import { listPublicPages } from "@/content/pages";
import { JOURNEY_STEPS } from "@/content/journey";

const ALL_COPY = JSON.stringify([
  APPLICANT_TYPES,
  FUNDING_CATEGORIES,
  HOME_FAQS,
  HOW_IT_WORKS_FAQS,
  LEGAL_DOCUMENTS,
  JOURNEY_STEPS,
]);

describe("opportunity catalogue vocabulary", () => {
  it("uses unique category slugs and names", () => {
    expect(new Set(FUNDING_CATEGORIES.map((entry) => entry.slug)).size).toBe(
      FUNDING_CATEGORIES.length,
    );
    expect(new Set(FUNDING_CATEGORIES.map((entry) => entry.name)).size).toBe(
      FUNDING_CATEGORIES.length,
    );
  });
});

describe("content honesty", () => {
  it("contains no testimonials, reviews or invented social proof", () => {
    for (const phrase of [
      "testimonial",
      "trusted by",
      "our customers",
      "5-star",
      "award-winning",
      "world-class",
    ]) {
      expect(ALL_COPY.toLowerCase()).not.toContain(phrase);
    }
    expect(ALL_COPY.toLowerCase()).not.toMatch(/\brated\b/);
  });

  it("contains no funding amounts or prices", () => {
    expect(ALL_COPY).not.toMatch(/₦\s?\d/);
    expect(ALL_COPY).not.toMatch(/£\s?\d/);
    expect(ALL_COPY).not.toMatch(/\$\s?\d/);
  });

  it("states plainly that CARAVAN is not a funder", () => {
    const answer = HOME_FAQS.find((item) => item.question === "Is CARAVAN a funder?");
    expect(answer?.answer.startsWith("No.")).toBe(true);
  });

  it("states plainly that funding is not guaranteed", () => {
    const answer = HOME_FAQS.find((item) => item.question.includes("guarantee funding"));
    expect(answer?.answer.startsWith("No.")).toBe(true);
  });

  it("marks every planned journey step as planned", () => {
    const available = JOURNEY_STEPS.filter((step) => step.status === "available");
    expect(available).toHaveLength(1);
    expect(available[0]?.title).toBe("Identify the applicant type");
  });

  it("labels legal documents as preliminary drafts", () => {
    const documents = [PRIVACY, TERMS, COOKIES];
    for (const document of documents) {
      const text = JSON.stringify(document).toLowerCase();
      expect(text).toContain("not legal advice");
      expect(document.draftDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    // A draft date must never be in the future or malformed: a reader uses it to
    // judge how current the notice is.
    const today = new Date().toISOString().slice(0, 10);
    for (const document of documents) {
      expect(document.draftDate <= today).toBe(true);
    }
  });
});

describe("applicant pathways", () => {
  it("defines seven unique pathways with routes", () => {
    expect(APPLICANT_TYPES).toHaveLength(7);
    expect(new Set(APPLICANT_TYPES.map((entry) => entry.slug)).size).toBe(7);
    expect(new Set(APPLICANT_TYPES.map((entry) => entry.route)).size).toBe(7);

    for (const applicant of APPLICANT_TYPES) {
      expect(applicant.route).toBe(`/for-${applicant.slug}`);
      expect(applicant.needs.length).toBeGreaterThanOrEqual(3);
      expect(applicant.caravansRole.length).toBeGreaterThanOrEqual(3);
      expect(applicant.caveat.length).toBeGreaterThan(20);
    }
  });

  it("only references categories that exist", () => {
    const known = new Set(FUNDING_CATEGORIES.map((category) => category.slug));
    for (const applicant of APPLICANT_TYPES) {
      expect(applicant.categories.length).toBeGreaterThan(0);
      for (const category of applicant.categories) {
        expect(known.has(category)).toBe(true);
      }
    }
  });
});

describe("public page registry", () => {
  it("lists unique paths and titles", () => {
    const pages = listPublicPages();
    expect(new Set(pages.map((page) => page.path)).size).toBe(pages.length);
    expect(new Set(pages.map((page) => page.title)).size).toBe(pages.length);
    for (const page of pages) {
      expect(page.path.startsWith("/")).toBe(true);
      expect(page.description.length).toBeGreaterThan(40);
      expect(page.priority).toBeGreaterThan(0);
      expect(page.priority).toBeLessThanOrEqual(1);
    }
  });

  it("covers every public route promised by the programme", () => {
    const paths = new Set(listPublicPages().map((page) => page.path));
    for (const path of [
      "/",
      "/about",
      "/how-it-works",
      "/opportunities",
      "/who-we-serve",
      "/contact",
      "/privacy",
      "/terms",
      "/cookies",
      ...APPLICANT_TYPES.map((entry) => entry.route),
    ]) {
      expect(paths.has(path)).toBe(true);
    }
  });
});

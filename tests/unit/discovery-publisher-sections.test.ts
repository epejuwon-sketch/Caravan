import { describe, expect, it } from "vitest";

import { evaluatePublisherPage } from "@/modules/discovery/publishers";
import { boiRule } from "@/modules/discovery/publishers/rules/boi";

/**
 * Carry-forward defect R-192: the Bank of Industry publishes two concurrent
 * REOIs on one page. Before the section model the page became one record, so
 * one call's eligibility and closing time were attributed to the other.
 *
 * The fixture is a reduced copy of the live page's structure and wording,
 * captured 2026-12-05. It is short on purpose: the rule's job is to split on the
 * publisher's own heading, not to understand the prose.
 */
const TWO_CALL_PAGE = `<!doctype html><html><head>
  <title>Adaptation Fund - Bank of Industry</title>
  <meta property="og:site_name" content="Bank of Industry">
</head><body>
<main id="content">
  <h1>Adaptation Fund</h1>
  <h2>Partially Repayable Project Preparation and Adaptation Investment Readiness Facility</h2>
  <h2>Open Opportunities</h2>
  <p>BOI is running two concurrent Requests for Expressions of Interest (REOIs) for the Facility.</p>
  <h3>Executing Entity 1 (EE1): Programme Management and Technical Advisory Firm</h3>
  <p>Firms to serve as the Facility's PMU: pipeline development, programme oversight, monitoring, reporting and first-level grievances.</p>
  <p>Closes: Tuesday 15 December 2026, 4:00pm (WAT)</p>
  <p><a href="https://onlineportal.boi.ng/apply">View requirements and apply</a></p>
  <h3>Executing Entity 2 (EE2): Independent Verification Agents (IVAs)</h3>
  <p>Firms and consortia to independently verify preparation outputs, compliance, financial close and post-close reporting.</p>
  <p>Closes: Tuesday 15 December 2026, 4:00pm (WAT)</p>
  <p><a href="https://onlineportal.boi.ng/apply">View requirements and apply</a></p>
  <h3>Apply for one role only</h3>
  <p>Applicants may bid for one executing entity, not both.</p>
  <h2>Enquiries</h2>
  <p>Enquiries should be sent to adaptationfund@boi.ng before the closing date.</p>
</main>
</body></html>`;

const SINGLE_CALL_PAGE = `<!doctype html><html><head>
  <title>Adaptation Fund - Bank of Industry</title>
</head><body>
<main id="content">
  <h1>Adaptation Fund</h1>
  <h2>Open Opportunities</h2>
  <h3>Executing Entity 1 (EE1): Programme Management and Technical Advisory Firm</h3>
  <p>Firms to serve as the Facility's PMU: pipeline development, programme oversight and reporting.</p>
  <p>Closes: Tuesday 15 December 2026, 4:00pm (WAT)</p>
</main>
</body></html>`;

function evaluate(html: string) {
  return evaluatePublisherPage({
    rule: boiRule,
    html,
    url: "https://www.boi.ng/sustainability/adaptation-fund/",
  });
}

describe("publisher sections", () => {
  it("splits a page that states two concurrent calls", () => {
    const page = evaluate(TWO_CALL_PAGE);
    expect(page.sections).toHaveLength(2);
    expect(page.sections.map((section) => section.label)).toEqual([
      "Executing Entity 1 (EE1): Programme Management and Technical Advisory Firm",
      "Executing Entity 2 (EE2): Independent Verification Agents (IVAs)",
    ]);
  });

  it("keeps each call's own wording and evidence", () => {
    const [first, second] = evaluate(TWO_CALL_PAGE).sections;
    expect(first?.content.text).toContain(
      "Programme Management and Technical Advisory Firm",
    );
    expect(first?.content.text).not.toContain("independently verify");
    expect(second?.content.text).toContain("independently verify");
    expect(second?.content.text).not.toContain("pipeline development");
  });

  it("ends a call at the next heading of the same rank", () => {
    const [, second] = evaluate(TWO_CALL_PAGE).sections;
    // The "Apply for one role only" and "Enquiries" blocks follow EE2. Neither
    // belongs to the call, and an enquiry address is not an application route.
    expect(second?.content.text).not.toContain("Enquiries should be sent");
    expect(second?.content.text).not.toContain("bid for one executing entity");
  });

  it("names the fund as well as the call in the title", () => {
    const [first] = evaluate(TWO_CALL_PAGE).sections;
    expect(first?.content.title).toContain("Adaptation Fund");
    expect(first?.content.title).toContain("Executing Entity 1 (EE1)");
  });

  it("gives each call a distinct key", () => {
    const keys = evaluate(TWO_CALL_PAGE).sections.map((section) => section.key);
    expect(new Set(keys).size).toBe(2);
    expect(keys.every((key) => key.length > 0)).toBe(true);
  });

  it("does not split a page that states one call", () => {
    expect(evaluate(SINGLE_CALL_PAGE).sections).toHaveLength(0);
  });

  it("does not split on headings the rule does not name", () => {
    const html = SINGLE_CALL_PAGE.replace(
      "<h2>Open Opportunities</h2>",
      "<h2>Open Opportunities</h2><h3>Delivery structure</h3><h3>Key facts</h3>",
    );
    expect(evaluate(html).sections).toHaveLength(0);
  });

  it("drops a section too short to stand on its own", () => {
    const html = TWO_CALL_PAGE.replace(
      "<p>Firms and consortia to independently verify preparation outputs, compliance, financial close and post-close reporting.</p>",
      "<p>Short.</p>",
    ).replace("<p>Closes: Tuesday 15 December 2026, 4:00pm (WAT)</p>", "");
    expect(evaluate(html).sections).toHaveLength(1);
  });
});

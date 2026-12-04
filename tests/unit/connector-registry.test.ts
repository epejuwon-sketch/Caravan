import { describe, expect, it } from "vitest";

import {
  findConnector,
  listConnectors,
  validateConnectorConfig,
} from "@/modules/discovery/connectors/registry";

describe("connector registry", () => {
  it("exposes a stable, uniquely identified set", () => {
    const ids = listConnectors().map((connector) => connector.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const connector of listConnectors()) {
      expect(connector.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(connector.accessPolicy.termsReviewRequired).toBe(true);
    }
  });

  it("marks the six built-in retrieval methods as available", () => {
    for (const id of ["rss", "atom", "json_feed", "html", "xml", "text"]) {
      const connector = findConnector(id);
      expect(connector?.status, id).toBe("available");
      expect(connector?.capabilities.retrieval, id).toBe(true);
      expect(validateConnectorConfig(id, {}), id).toEqual({ ok: true });
    }
  });

  it("refuses a planned connector rather than pretending it works", () => {
    const result = validateConnectorConfig("json_api", {
      endpoint: "https://api.example.org/v1",
      apiVersion: "1",
    });
    expect(result.ok).toBe(false);
    expect(findConnector("json_api")?.status).toBe("planned");
  });

  it("rejects unknown connectors and invalid configuration", () => {
    expect(validateConnectorConfig("scraper_v9", {}).ok).toBe(false);
    expect(validateConnectorConfig("html", { listingPath: 42 }).ok).toBe(false);
    expect(validateConnectorConfig("curated_import", { format: "xml" }).ok).toBe(false);
  });

  it("declares an attribution requirement on every feed and page connector", () => {
    for (const connector of listConnectors().filter((c) => c.status === "available")) {
      expect(connector.accessPolicy.attributionRequired).toBe(true);
    }
  });
});

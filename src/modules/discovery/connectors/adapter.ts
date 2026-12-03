import type { ConnectorDocument } from "./index";

/**
 * Partner/API adapter interface.
 *
 * Some funders publish a documented JSON API or provide a partner feed. An
 * adapter converts an already-retrieved payload into candidate documents. It
 * is deliberately small, and deliberately not a crawler: the transport,
 * allow-list, SSRF checks, rate limits and provenance stay in the shared
 * pipeline, so an adapter cannot bypass them.
 *
 * No adapter is registered yet. Adding one requires: a documented endpoint, the
 * partner's permission, a source registered in the allow-list, fixtures from the
 * real payload, and a test that the adapter rejects a malformed payload rather
 * than producing partial records.
 */

export interface AdapterDescriptor {
  readonly id: string;
  readonly name: string;
  readonly method: "json_api" | "xml_api" | "csv_endpoint";
  readonly docsUrl: string;
  readonly status: "available" | "planned" | "retired";
}

export interface AdapterContext {
  readonly baseUrl: string;
  readonly maxItems: number;
}

export interface OpportunitySourceAdapter {
  readonly descriptor: AdapterDescriptor;
  /** Pure conversion. Throws on a payload it does not understand. */
  toDocuments(payload: unknown, context: AdapterContext): ConnectorDocument[];
}

export class AdapterRegistry {
  private readonly adapters = new Map<string, OpportunitySourceAdapter>();

  register(adapter: OpportunitySourceAdapter): void {
    const { id } = adapter.descriptor;
    if (this.adapters.has(id)) throw new Error(`Adapter ${id} is already registered.`);
    this.adapters.set(id, adapter);
  }

  get(id: string): OpportunitySourceAdapter | null {
    return this.adapters.get(id) ?? null;
  }

  list(): AdapterDescriptor[] {
    return [...this.adapters.values()].map((adapter) => adapter.descriptor);
  }
}

export const adapterRegistry = new AdapterRegistry();

"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { AppError } from "@/lib/errors";
import { addNote } from "@/modules/applications/notes";
import { recordReviewDecision } from "@/modules/applications/review";
import type { ReviewDecision } from "@/modules/applications/lifecycle";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";
import {
  approveProductionUse,
  configureIntegration,
  disconnectIntegration,
  runConnectionTest,
} from "@/modules/integrations/registry";
import { testConnection } from "@/modules/intelligence/service";
import { recordReadinessClaimDecision } from "@/modules/readiness/review";

/**
 * Administrative server actions. Each delegates to a service that checks the
 * reviewer grant and the specific permission, so the form cannot widen access.
 */

function value(form: FormData, name: string): string {
  const raw = form.get(name);
  return typeof raw === "string" ? raw.trim() : "";
}

async function actorOrRedirect(next: string) {
  const actor = await getActor();
  if (!actor) redirect(`/login?next=${encodeURIComponent(next)}`);
  return actor;
}

function back(path: string, key: "notice" | "error", message: string): never {
  redirect(`${path}?${key}=${encodeURIComponent(message)}`);
}

function messageOf(error: unknown): string {
  if (error instanceof AppError) return error.message;
  return "Something went wrong. Nothing was changed.";
}

async function run(
  path: string,
  success: string,
  operation: () => Promise<unknown>,
  revalidate: readonly string[] = [],
): Promise<never> {
  try {
    await operation();
  } catch (error) {
    back(path, "error", messageOf(error));
  }
  revalidatePath(path);
  for (const extra of revalidate) revalidatePath(extra);
  back(path, "notice", success);
}

export async function configureIntegrationAction(form: FormData): Promise<never> {
  const provider = value(form, "provider");
  const path = "/admin/integrations";
  const actor = await actorOrRedirect(path);

  const configuration: Record<string, string> = {};
  for (const [key, raw] of form.entries()) {
    if (key === "provider" || key === "$ACTION_ID") continue;
    if (typeof raw === "string" && raw.trim().length > 0) configuration[key] = raw.trim();
  }

  return run(
    path,
    "Configuration saved. Run a connection test to verify it.",
    async () => {
      await configureIntegration(getDatabase(), actor, { provider, configuration });
    },
  );
}

export async function testIntegrationAction(form: FormData): Promise<never> {
  const provider = value(form, "provider");
  const path = "/admin/integrations";
  const actor = await actorOrRedirect(path);

  let message = "Connection test finished.";
  try {
    const result = await runConnectionTest(getDatabase(), actor, provider);
    message = result.outcome.ok
      ? "Connection test passed."
      : `Connection test failed: ${result.outcome.errorCategory}.`;
  } catch (error) {
    back(path, "error", messageOf(error));
  }
  revalidatePath(path);
  back(path, "notice", message);
}

export async function approveIntegrationAction(form: FormData): Promise<never> {
  const provider = value(form, "provider");
  const path = "/admin/integrations";
  const actor = await actorOrRedirect(path);

  return run(path, "Production use approved.", async () => {
    await approveProductionUse(getDatabase(), actor, provider);
  });
}

export async function disconnectIntegrationAction(form: FormData): Promise<never> {
  const provider = value(form, "provider");
  const path = "/admin/integrations";
  const actor = await actorOrRedirect(path);

  return run(path, "Provider disconnected.", async () => {
    await disconnectIntegration(getDatabase(), actor, provider);
  });
}

export async function readinessDecisionAction(form: FormData): Promise<never> {
  const path = "/admin/readiness";
  const actor = await actorOrRedirect(path);
  const claimId = value(form, "claimId");

  return run(path, "Readiness decision recorded.", async () => {
    await recordReadinessClaimDecision(getDatabase(), actor, {
      claimId,
      decision: value(form, "decision") as
        "approved" | "rejected" | "clarification_requested",
      note: value(form, "note"),
    });
  });
}

export async function applicationDecisionAction(form: FormData): Promise<never> {
  const applicationId = value(form, "applicationId");
  const path = `/admin/applications/${applicationId}`;
  const actor = await actorOrRedirect(path);

  return run(
    path,
    "Reviewer decision recorded.",
    async () => {
      await recordReviewDecision(getDatabase(), actor, {
        applicationId,
        decision: value(form, "decision") as ReviewDecision,
        reason: value(form, "reason"),
      });
    },
    ["/admin/applications"],
  );
}

export async function applicationNoteAction(form: FormData): Promise<never> {
  const applicationId = value(form, "applicationId");
  const path = `/admin/applications/${applicationId}`;
  const actor = await actorOrRedirect(path);

  return run(path, "Internal note saved.", async () => {
    await addNote(getDatabase(), actor, {
      applicationId,
      body: value(form, "body"),
      visibility: "internal",
    });
  });
}

/**
 * Real provider request. The action reports what the provider said, and a
 * failure is reported as a failure — there is no simulated success path.
 */
export async function testIntelligenceAction(form: FormData): Promise<never> {
  void form;
  const path = "/admin/intelligence";
  const actor = await actorOrRedirect(path);

  let message = "Provider test finished.";
  try {
    const result = await testConnection(getDatabase(), actor);
    message = `Live provider test passed in ${result.latencyMs}ms on ${result.modelReported ?? result.model}.`;
  } catch (error) {
    back(path, "error", messageOf(error));
  }
  revalidatePath(path);
  back(path, "notice", message);
}

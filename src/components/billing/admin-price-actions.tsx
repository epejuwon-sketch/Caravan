"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { sendJson } from "@/lib/auth-client";

type Status =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; message: string }
  | { kind: "error"; message: string };

export interface AdminPriceActionsProps {
  readonly priceId: string;
  readonly status: string;
}

/**
 * Only actions the server accepts for the current status are shown. The server
 * still re-checks the transition and the separation-of-duties rule.
 */
export function AdminPriceActions({ priceId, status }: AdminPriceActionsProps) {
  const router = useRouter();
  const [state, setState] = useState<Status>({ kind: "idle" });
  const [note, setNote] = useState("");

  const actions: ReadonlyArray<{ action: string; label: string; needsNote: boolean }> =
    status === "draft"
      ? [{ action: "submit", label: "Submit for approval", needsNote: false }]
      : status === "pending_approval"
        ? [
            { action: "approve", label: "Approve", needsNote: true },
            { action: "reject", label: "Reject", needsNote: true },
          ]
        : status === "approved"
          ? [{ action: "activate", label: "Activate", needsNote: false }]
          : status === "active"
            ? [{ action: "retire", label: "Retire", needsNote: true }]
            : [];

  if (actions.length === 0) return null;

  async function run(action: string, needsNote: boolean): Promise<void> {
    setState({ kind: "saving" });
    const result = await sendJson<unknown>(
      `/api/v1/admin/prices/${priceId}`,
      needsNote ? { action, note } : { action },
      "POST",
    );
    if (result.ok) {
      setState({ kind: "saved", message: `Recorded: ${action}.` });
      router.refresh();
      return;
    }
    setState({ kind: "error", message: result.error.message });
  }

  return (
    <div className="mt-3 space-y-2">
      {actions.some((entry) => entry.needsNote) ? (
        <textarea
          value={note}
          onChange={(event) => setNote(event.target.value)}
          rows={2}
          placeholder="Reason (at least 10 characters)"
          className="w-full rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-sm text-caravan-ink"
        />
      ) : null}
      <div className="flex flex-wrap gap-2">
        {actions.map((entry) => (
          <button
            key={entry.action}
            type="button"
            disabled={
              state.kind === "saving" || (entry.needsNote && note.trim().length < 10)
            }
            onClick={() => void run(entry.action, entry.needsNote)}
            className="rounded-md border border-caravan-line px-3 py-1.5 text-sm text-caravan-ink disabled:opacity-50"
          >
            {entry.label}
          </button>
        ))}
      </div>
      {state.kind === "saved" ? (
        <p role="status" className="text-sm text-caravan-gold">
          {state.message}
        </p>
      ) : null}
      {state.kind === "error" ? (
        <p role="alert" className="text-sm text-caravan-danger">
          {state.message}
        </p>
      ) : null}
    </div>
  );
}

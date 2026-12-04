"use client";

import { useState } from "react";

import { BUTTON, INPUT, type Call, toMinorUnits } from "./application-ui";

export function BudgetForms({
  base,
  busy,
  call,
  currency,
}: {
  readonly base: string;
  readonly busy: boolean;
  readonly call: Call;
  readonly currency: string;
}) {
  const [amount, setAmount] = useState("");
  const [label, setLabel] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unitCost, setUnitCost] = useState("");
  const [contribution, setContribution] = useState<"requested" | "applicant" | "other">(
    "requested",
  );

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="rounded-md border border-caravan-line p-4">
        <h3 className="text-sm font-semibold text-caravan-ink">Amount requested</h3>
        <label className="mt-2 block text-xs text-caravan-muted">
          Amount ({currency})
          <input
            className={INPUT}
            inputMode="decimal"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </label>
        <button
          type="button"
          className={`${BUTTON} mt-2`}
          disabled={busy || amount.trim() === ""}
          onClick={() =>
            call(
              `${base}/budget`,
              { amountMinor: toMinorUnits(amount), currencyCode: currency, notes: null },
              "PUT",
            )
          }
        >
          Save request
        </button>
      </div>

      <div className="rounded-md border border-caravan-line p-4">
        <h3 className="text-sm font-semibold text-caravan-ink">Add a budget line</h3>
        <label className="mt-2 block text-xs text-caravan-muted">
          What is it for?
          <input
            className={INPUT}
            value={label}
            maxLength={200}
            onChange={(event) => setLabel(event.target.value)}
          />
        </label>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <label className="block text-xs text-caravan-muted">
            Quantity
            <input
              className={INPUT}
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
            />
          </label>
          <label className="block text-xs text-caravan-muted">
            Unit cost ({currency})
            <input
              className={INPUT}
              inputMode="decimal"
              value={unitCost}
              onChange={(event) => setUnitCost(event.target.value)}
            />
          </label>
        </div>
        <label className="mt-2 block text-xs text-caravan-muted">
          Funded by
          <select
            className={INPUT}
            value={contribution}
            onChange={(event) =>
              setContribution(event.target.value as "requested" | "applicant" | "other")
            }
          >
            <option value="requested">The funder</option>
            <option value="applicant">Us</option>
            <option value="other">Another funder</option>
          </select>
        </label>
        <button
          type="button"
          className={`${BUTTON} mt-2`}
          disabled={busy || label.trim() === "" || unitCost.trim() === ""}
          onClick={() =>
            call(`${base}/budget`, {
              label: label.trim(),
              quantity,
              unitCostMinor: toMinorUnits(unitCost),
              contribution,
            }).then(() => {
              setLabel("");
              setUnitCost("");
              setQuantity("1");
            })
          }
        >
          Add line
        </button>
      </div>
    </div>
  );
}

export function TaskForm({
  base,
  busy,
  call,
}: {
  readonly base: string;
  readonly busy: boolean;
  readonly call: Call;
}) {
  const [title, setTitle] = useState("");
  const [dueAt, setDueAt] = useState("");

  return (
    <div className="flex flex-wrap items-end gap-2 rounded-md border border-caravan-line p-4">
      <label className="text-xs text-caravan-muted">
        Task
        <input
          className={INPUT}
          value={title}
          maxLength={200}
          onChange={(event) => setTitle(event.target.value)}
        />
      </label>
      <label className="text-xs text-caravan-muted">
        Due (your own reminder)
        <input
          type="date"
          className={INPUT}
          value={dueAt}
          onChange={(event) => setDueAt(event.target.value)}
        />
      </label>
      <button
        type="button"
        className={BUTTON}
        disabled={busy || title.trim() === ""}
        onClick={() =>
          call(`${base}/tasks`, {
            title: title.trim(),
            ...(dueAt ? { dueAt: new Date(`${dueAt}T12:00:00Z`).toISOString() } : {}),
          }).then(() => {
            setTitle("");
            setDueAt("");
          })
        }
      >
        Add task
      </button>
    </div>
  );
}

export function AwardForm({
  base,
  busy,
  call,
}: {
  readonly base: string;
  readonly busy: boolean;
  readonly call: Call;
}) {
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState("NGN");
  const [awardedAt, setAwardedAt] = useState("");
  const [evidence, setEvidence] = useState("");

  return (
    <div className="rounded-md border border-caravan-line p-4">
      <h3 className="text-sm font-semibold text-caravan-ink">Record the award</h3>
      <p className="mt-1 text-sm text-caravan-muted">
        Only record an award you can evidence: an award letter, an email from the funder
        or a portal confirmation. A reviewer will check it.
      </p>
      <div className="mt-2 grid gap-2 md:grid-cols-3">
        <label className="text-xs text-caravan-muted">
          Amount
          <input
            className={INPUT}
            inputMode="decimal"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </label>
        <label className="text-xs text-caravan-muted">
          Currency
          <input
            className={INPUT}
            value={currency}
            maxLength={3}
            onChange={(event) => setCurrency(event.target.value.toUpperCase())}
          />
        </label>
        <label className="text-xs text-caravan-muted">
          Awarded on
          <input
            type="date"
            className={INPUT}
            value={awardedAt}
            onChange={(event) => setAwardedAt(event.target.value)}
          />
        </label>
      </div>
      <label className="mt-2 block text-xs text-caravan-muted">
        Evidence
        <textarea
          className={INPUT}
          rows={3}
          value={evidence}
          onChange={(event) => setEvidence(event.target.value)}
        />
      </label>
      <button
        type="button"
        className={`${BUTTON} mt-2`}
        disabled={
          busy || amount.trim() === "" || awardedAt === "" || evidence.trim() === ""
        }
        onClick={() =>
          call(`${base}/awards`, {
            amountMinor: toMinorUnits(amount),
            currencyCode: currency,
            awardedAt: new Date(`${awardedAt}T12:00:00Z`).toISOString(),
            evidenceNote: evidence.trim(),
          })
        }
      >
        Record award
      </button>
    </div>
  );
}

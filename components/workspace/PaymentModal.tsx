"use client";

import { Fragment, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { Field, MoneyInput } from "@/components/ui/Field";
import { Icon } from "@/components/ui/Icon";
import { useI18n } from "@/components/ui/I18nProvider";
import { useToast } from "@/components/ui/Toaster";
import { useActionToast } from "@/components/ui/useActionToast";
import { recordPaymentAction } from "@/lib/actions/workspace";
import { interpolate } from "@/lib/i18n/dictionaries";
import { formatAmount, formatMoney, toInputAmount, todayIso } from "@/lib/format";
import { useCurrency } from "@/components/ui/CurrencyProvider";
import { fitsCurrency, type CurrencyCode } from "@/lib/currency";
import { fromDecimalString, millimes, toDecimalString } from "@/lib/money";
import { PAYMENT_METHODS } from "@/lib/domain/payments/methods";
import { ModalButton } from "./ModalButton";
import { ModalActions } from "./ModalActions";
import { fold } from "@/lib/text";
import { ViewedCycleField } from "@/components/shell/ViewedCycle";

/**
 * One charge a payment can settle and what it still owes (a paid one owes 0):
 * a unit's charge in the cycle on screen, or — with `cycleName` — one of an
 * earlier cycle, still unpaid there; the money counts in the cycle on screen.
 */
export interface OutstandingLot {
  assessmentId: string;
  lotId: string;
  /** The earlier cycle this charge is from; null for the cycle on screen. */
  cycleName: string | null;
  code: string;
  bloc: string;
  /** Its owners in the cycle (several when co-owned). */
  owners: { id: string; name: string }[];
  /** Their names joined, for display. */
  ownerName: string | null;
  remainingMillimes: number;
  partlyPaid: boolean;
}

function parse(raw: string, currency: CurrencyCode): number | null {
  try {
    const value = fromDecimalString(raw.replace(",", "."));
    return value > 0 && fitsCurrency(value, currency) ? value : null;
  } catch {
    return null;
  }
}

/** An existing payment, as the edit form starts from it. */
export interface EditablePayment {
  id: string;
  /** "YYYY-MM-DD" */
  date: string;
  method: (typeof PAYMENT_METHODS)[number];
  note: string | null;
  allocations: { assessmentId: string; amountMillimes: number }[];
  /** What it brings in beyond the charges it pays. */
  otherMillimes: number;
  payerName: string | null;
}

export function PaymentButton({
  residenceId,
  lots,
  label,
  lotId,
  className,
}: {
  residenceId: string;
  lots: OutstandingLot[];
  label?: string;
  /** A lot to start from: its charge in this cycle, or its earlier ones when that is paid. */
  lotId?: string;
  className?: string;
}) {
  const { t } = useI18n();
  return (
    <ModalButton label={label ?? t.newPayment} className={className}>
      {(close) => <PaymentModal residenceId={residenceId} lots={lots} lotId={lotId} onClose={close} />}
    </ModalButton>
  );
}

const MAX_RESULTS = 6;

/** Lower case without accents, so "helene" finds "Hélène". */

/** A unit in the search results: its charges still owing, earlier cycles' first. */
interface UnitOption {
  lot: OutstandingLot;
  charges: OutstandingLot[];
  /** Owed on its charge in the cycle on screen. */
  remainingMillimes: number;
  /** Owed on its charges of earlier cycles. */
  earlierMillimes: number;
}

/** One unit in the search results: code, bloc, owner and what it owes in this cycle, earlier cycles aside. */
function LotOption({ unit, onPick }: { unit: UnitOption; onPick: () => void }) {
  const { t } = useI18n();
  const { code: currency } = useCurrency();
  const { lot } = unit;
  return (
    <button type="button" role="option" aria-selected="false" className="menu-item py-2.5" onClick={onPick}>
      <span className="flex flex-col">
        <span className="text-sm font-bold">
          {lot.code} <span className="font-medium text-muted">· {lot.bloc}</span>
        </span>
        <span className="text-xs text-muted">
          {lot.ownerName ?? t.noOwnerYet}
          {unit.earlierMillimes > 0 && (
            <span className="font-semibold text-ochre">
              {" "}
              · {interpolate(t.earlierUnpaid, { amount: formatAmount(unit.earlierMillimes, currency) })}
            </span>
          )}
        </span>
      </span>
      <span className="num text-sm font-bold">{formatAmount(unit.remainingMillimes, currency)}</span>
    </button>
  );
}

/** A charge by its unit, and its cycle when it is an earlier one: "C31 (2025)". */
function labelOf(lot: OutstandingLot): string {
  return lot.cycleName ? `${lot.code} (${lot.cycleName})` : lot.code;
}

/** The charges not yet in the form, one option per unit, in first-seen order. */
function unitOptions(charges: OutstandingLot[]): UnitOption[] {
  const byLot = new Map<string, UnitOption>();
  for (const charge of charges) {
    const unit = byLot.get(charge.lotId) ?? { lot: charge, charges: [], remainingMillimes: 0, earlierMillimes: 0 };
    unit.charges.push(charge);
    if (charge.cycleName) unit.earlierMillimes += charge.remainingMillimes;
    else unit.remainingMillimes += charge.remainingMillimes;
    // The unit shows as its charge in the cycle on screen when it has one.
    if (!charge.cycleName) unit.lot = charge;
    byLot.set(charge.lotId, unit);
  }
  return [...byLot.values()];
}

/**
 * Recording a payment starts from a unit: search it by code and it is added,
 * selected for its full remaining due. The payer is that unit's owner (set by
 * the server), and the owner's other unpaid units are offered right below,
 * unselected, for when they settle several at once.
 */
export function PaymentModal({
  residenceId,
  lots: unitLots,
  payment,
  lotId,
  onClose,
}: {
  residenceId: string;
  lots: OutstandingLot[];
  /** Start with this lot picked (see PaymentButton). */
  lotId?: string;
  /** Given: the form edits this payment instead of recording a new one. */
  payment?: EditablePayment;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const { code: currency, symbol } = useCurrency();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [query, setQuery] = useState("");
  // What each unit can still receive: its remaining due, plus — when editing —
  // what this payment already pays on it (that part is freed on save).
  const credit = new Map((payment?.allocations ?? []).map((a) => [a.assessmentId, a.amountMillimes]));
  const allLots = unitLots
    .map((l) => ({ ...l, remainingMillimes: l.remainingMillimes + (credit.get(l.assessmentId) ?? 0) }))
    .filter((l) => l.remainingMillimes > 0);
  // Units found by search (or already in the edited payment), in the order they were added.
  // Opened from a lot (lotId): its charges still owing, the one of this cycle selected — or
  // the earlier ones when this cycle's is paid, as when a unit is picked from the search.
  const startCharges = !payment && lotId ? unitLots.filter((l) => l.lotId === lotId && l.remainingMillimes > 0) : [];
  const startCurrent = startCharges.filter((l) => !l.cycleName);
  const startSelected = startCurrent.length ? startCurrent : startCharges;
  const [picked, setPicked] = useState<string[]>(() =>
    payment ? payment.allocations.map((a) => a.assessmentId) : startCharges.map((l) => l.assessmentId),
  );
  // Selected units and their typed amounts; no typed amount = the full remaining due.
  const [amounts, setAmounts] = useState<Record<string, string | null>>(() =>
    payment
      ? Object.fromEntries(payment.allocations.map((a) => [a.assessmentId, toInputAmount(a.amountMillimes, currency)]))
      : Object.fromEntries(startSelected.map((l) => [l.assessmentId, null])),
  );

  // Other income: on top of the charges, or alone; empty = none.
  const [other, setOther] = useState(() =>
    payment?.otherMillimes ? toInputAmount(payment.otherMillimes, currency) : "",
  );
  const otherValue = other.trim() ? parse(other, currency) : 0;

  const byId = new Map(allLots.map((l) => [l.assessmentId, l]));
  const pickedLots = picked.map((id) => byId.get(id)!).filter(Boolean);
  // The same owners' other unpaid units, offered unselected.
  const ownerIds = new Set(pickedLots.flatMap((l) => l.owners.map((o) => o.id)));
  const siblings = allLots.filter((l) => l.owners.some((o) => ownerIds.has(o.id)) && !picked.includes(l.assessmentId));
  const shown = [...pickedLots, ...siblings];

  // The search matches a unit code or an owner's name (ignoring case and accents). A unit
  // comes with its earlier cycles' unpaid charges, listed but not selected: only its charge
  // in this cycle is — or, when that one is paid, the earlier ones.
  const needle = fold(query.trim());
  const available = unitOptions(allLots.filter((l) => !shown.includes(l)));
  const codeMatches = needle
    ? available
        .filter((u) => fold(u.lot.code).includes(needle))
        .sort((a, b) => Number(!fold(a.lot.code).startsWith(needle)) - Number(!fold(b.lot.code).startsWith(needle)))
        .slice(0, MAX_RESULTS)
    : [];
  // An owner's name matching: every one of their unpaid units (co-owned ones too), plus a row to add them all.
  const ownerGroups: { name: string; units: UnitOption[] }[] = [];
  if (needle) {
    for (const unit of available) {
      if (codeMatches.includes(unit)) continue;
      for (const owner of unit.lot.owners) {
        if (!fold(owner.name).includes(needle)) continue;
        const group = ownerGroups.find((g) => g.name === owner.name);
        if (group) group.units.push(unit);
        else ownerGroups.push({ name: owner.name, units: [unit] });
      }
    }
  }
  const noMatch = needle !== "" && codeMatches.length === 0 && ownerGroups.length === 0;

  const add = (...units: UnitOption[]) => {
    const lots = units.flatMap((u) => u.charges);
    const chosen = units.flatMap((u) => {
      const current = u.charges.filter((c) => !c.cycleName);
      return current.length ? current : u.charges;
    });
    setPicked((current) => [...current, ...lots.map((l) => l.assessmentId)]);
    setAmounts((current) => ({ ...current, ...Object.fromEntries(chosen.map((l) => [l.assessmentId, null])) }));
    setQuery("");
  };

  const selected = shown.filter((l) => l.assessmentId in amounts);
  const amountOf = (lot: OutstandingLot) => {
    const typed = amounts[lot.assessmentId];
    return typed == null ? lot.remainingMillimes : parse(typed, currency);
  };
  const total = selected.reduce((sum, l) => sum + (amountOf(l) ?? 0), 0) + (otherValue ?? 0);

  const toggle = (lot: OutstandingLot) =>
    setAmounts((current) => {
      const next = { ...current };
      if (lot.assessmentId in next) delete next[lot.assessmentId];
      else next[lot.assessmentId] = null;
      return next;
    });

  // Checked client-side for an instant message; the server checks again.
  const prepare = (formData: FormData): boolean => {
    if (otherValue === null) {
      toast({ tone: "danger", text: interpolate(t.errAmountFor, { code: t.otherIncome }) });
      return false;
    }
    if (selected.length === 0 && otherValue === 0) {
      toast({ tone: "danger", text: t.errPickLot });
      return false;
    }
    for (const lot of selected) {
      const value = amountOf(lot);
      if (value === null) {
        toast({ tone: "danger", text: interpolate(t.errAmountFor, { code: labelOf(lot) }) });
        return false;
      }
      if (value > lot.remainingMillimes) {
        toast({
          tone: "danger",
          text: interpolate(t.errAmountExceeds, {
            code: labelOf(lot),
            amount: formatAmount(lot.remainingMillimes, currency),
          }),
        });
        return false;
      }
    }
    formData.set(
      "allocations",
      JSON.stringify(
        selected.map((lot) => ({
          assessmentId: lot.assessmentId,
          code: labelOf(lot),
          remaining: lot.remainingMillimes,
          amount: toDecimalString(millimes(amountOf(lot)!)),
        })),
      ),
    );
    return true;
  };
  const [submit, pending] = useActionToast(recordPaymentAction, onClose, prepare);

  return (
    <Modal
      title={payment ? t.editPayment : t.newPayment}
      subtitle={t.payHelp}
      size="wide"
      icon="income"
      onClose={onClose}
    >
      <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col gap-5">
        <input type="hidden" name="residenceId" value={residenceId} />
        <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
        {payment && <input type="hidden" name="paymentId" value={payment.id} />}
        {/* The money counts in the cycle on screen, earlier cycles' charges it pays too. */}
        <ViewedCycleField />

        <div className="grid grid-cols-2 gap-3">
          <Field label={t.method}>
            <select className="input" name="method" defaultValue={payment?.method ?? "CASH"}>
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {t[`method${m}`]}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t.date}>
            <input className="input" type="date" name="date" defaultValue={payment?.date ?? todayIso()} required />
          </Field>
        </div>

        <div className="relative flex flex-col gap-1.5">
          <Field label={t.searchLot}>
            <span className="relative">
              <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted">
                <Icon name="search" size={17} />
              </span>
              <input
                className="input pl-10"
                type="search"
                value={query}
                autoComplete="off"
                placeholder={allLots.length ? t.searchLotPlaceholder : t.allPaid}
                disabled={allLots.length === 0}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  // Enter adds the best match instead of submitting the form.
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (codeMatches[0]) add(codeMatches[0]);
                    else if (ownerGroups[0]) add(...ownerGroups[0].units);
                  }
                }}
              />
            </span>
          </Field>
          {needle && (
            <div
              className="popover scroll absolute inset-x-0 top-[78px] z-10 flex max-h-[320px] flex-col gap-0.5"
              role="listbox"
            >
              {noMatch && <span className="px-3 py-2.5 text-sm text-muted">{t.noLotMatch}</span>}
              {codeMatches.map((unit) => (
                <LotOption key={unit.lot.lotId} unit={unit} onPick={() => add(unit)} />
              ))}
              {ownerGroups.map((group) => (
                <Fragment key={group.name}>
                  {group.units.length > 1 && (
                    <button
                      type="button"
                      role="option"
                      aria-selected="false"
                      className="menu-item py-2.5 text-primary"
                      onClick={() => add(...group.units)}
                    >
                      <span className="flex flex-col">
                        <span className="text-sm font-bold">
                          {interpolate(t.allLotsOf, { name: group.name, count: group.units.length })}
                        </span>
                        <span className="text-xs text-muted">{group.units.map((u) => u.lot.code).join(", ")}</span>
                      </span>
                      <span className="num text-sm font-bold">
                        {formatAmount(
                          group.units.reduce((sum, u) => sum + u.remainingMillimes, 0),
                          currency,
                        )}
                      </span>
                    </button>
                  )}
                  {group.units.map((unit) => (
                    <LotOption key={unit.lot.lotId} unit={unit} onPick={() => add(unit)} />
                  ))}
                </Fragment>
              ))}
            </div>
          )}
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-2">
          <span className="text-[13px] font-semibold text-ink-2">{t.lotsCovered}</span>
          {shown.length === 0 && (
            <span className="text-sm text-muted">{allLots.length ? t.searchToStart : t.allPaid}</span>
          )}
          <div className="scroll flex min-h-[120px] flex-1 flex-col gap-2 pr-1">
            {shown.map((lot, i) => {
              const on = lot.assessmentId in amounts;
              const value = on ? amountOf(lot) : null;
              const partial = on && value !== null && value < lot.remainingMillimes;
              const firstSibling = i === pickedLots.length;
              return (
                <Fragment key={lot.assessmentId}>
                  {firstSibling && (
                    <span className="label-caps pt-1 text-[11px]">
                      {interpolate(t.otherLotsOf, {
                        name: [...new Set(pickedLots.flatMap((l) => l.owners.map((o) => o.name)))].join(", "),
                      })}
                    </span>
                  )}
                  <div
                    className={`grid items-center gap-3.5 rounded-xl border px-3.5 py-2.5 ${
                      on
                        ? "grid-cols-[28px_1fr_110px] border-primary bg-primary-tint sm:grid-cols-[28px_1fr_110px_180px]"
                        : "grid-cols-[28px_1fr_110px] border-line"
                    }`}
                  >
                    <button
                      type="button"
                      className="check"
                      aria-pressed={on}
                      aria-label={labelOf(lot)}
                      onClick={() => toggle(lot)}
                    >
                      {on && <Icon name="check" size={14} strokeWidth={3} />}
                    </button>
                    <span className="flex flex-col gap-0.5">
                      <span className="text-sm font-bold">
                        {lot.code} <span className="font-medium text-muted">· {lot.bloc}</span>
                        {lot.ownerName && <span className="font-medium text-muted"> · {lot.ownerName}</span>}
                      </span>
                      {lot.cycleName && (
                        <span className="text-xs font-bold text-neg">
                          {interpolate(t.earlierChargeOf, { name: lot.cycleName })}
                        </span>
                      )}
                      {lot.partlyPaid && <span className="text-xs font-bold text-ochre">{t.partialAlready}</span>}
                    </span>
                    <span className="flex flex-col items-end gap-0.5">
                      <span className="label-caps text-[11px]">{t.due}</span>
                      <span className="num text-sm font-bold">{formatMoney(lot.remainingMillimes, currency)}</span>
                    </span>
                    {on && (
                      // On a phone the amount takes its own line under the lot.
                      <span className="col-span-full flex flex-col gap-1 sm:col-auto">
                        <span className="input-group input-group-sm">
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={interpolate(t.amountFor, { code: labelOf(lot) })}
                            value={amounts[lot.assessmentId] ?? toInputAmount(lot.remainingMillimes, currency)}
                            onChange={(event) => setAmounts((c) => ({ ...c, [lot.assessmentId]: event.target.value }))}
                          />
                          <span className="input-addon px-2 text-xs">{symbol}</span>
                        </span>
                        {partial && (
                          <span className="flex justify-between gap-1.5 text-[11px] font-semibold text-ochre">
                            {interpolate(t.partialHint, {
                              amount: formatAmount(lot.remainingMillimes - value!, currency),
                            })}
                            <button
                              type="button"
                              className="btn btn-link text-[11px]"
                              onClick={() => setAmounts((c) => ({ ...c, [lot.assessmentId]: null }))}
                            >
                              {t.payAll}
                            </button>
                          </span>
                        )}
                      </span>
                    )}
                  </div>
                </Fragment>
              );
            })}
          </div>
        </div>

        <div className={`grid gap-3 ${selected.length === 0 ? "sm:grid-cols-2" : ""}`}>
          <Field label={t.otherIncome} hint={t.otherIncomeHelp}>
            <MoneyInput name="other" value={other} onChange={(event) => setOther(event.target.value)} />
          </Field>
          {/* No charge to say who paid: they are named here. */}
          {selected.length === 0 && (
            <Field label={t.payerNameLabel}>
              <input className="input" name="payerName" maxLength={120} defaultValue={payment?.payerName ?? ""} />
            </Field>
          )}
        </div>

        <div className="well flex items-center justify-between px-4 py-3.5">
          <span className="text-sm text-ink-2">
            {selected.length} {t.lotsSelected}
          </span>
          <span className="num text-[22px] font-bold">
            {formatMoney(total, currency)} <span className="text-[13px] text-muted">{symbol}</span>
          </span>
        </div>

        <Field label={t.note}>
          <textarea
            className="input"
            name="note"
            rows={2}
            maxLength={500}
            defaultValue={payment?.note ?? ""}
            placeholder={t.notePlaceholder}
          />
        </Field>

        <ModalActions onCancel={onClose} submitLabel={payment ? t.saveChanges : t.recordPayment} pending={pending} />
      </form>
    </Modal>
  );
}

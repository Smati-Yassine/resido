"use client";

import { useState } from "react";
import { Badge, EmptyState, type BadgeTone } from "@/components/ui/Display";
import { useI18n } from "@/components/ui/I18nProvider";
import { useCurrency } from "@/components/ui/CurrencyProvider";
import { FilterChips, SearchField } from "@/components/ui/Filters";
import { Modal } from "@/components/ui/Modal";
import { LotRowActions } from "@/components/workspace/LotRowActions";
import { PaymentButton, type OutstandingLot } from "@/components/workspace/PaymentModal";
import type { EditableLot } from "@/components/workspace/LotModals";
import { formatAmount, formatMoney, initials, percent } from "@/lib/format";
import { interpolate } from "@/lib/i18n/dictionaries";
import { fold } from "@/lib/text";

type Status = "PAID" | "PARTIAL" | "UNPAID";
const TONE: Record<Status, BadgeTone> = { PAID: "paid", PARTIAL: "partial", UNPAID: "unpaid" };

/** One lot as the page shows it for the cycle on screen. */
export interface LotItem {
  id: string;
  code: string;
  blocId: string | null;
  blocName: string;
  ownerName: string | null;
  /** What the cycle bills the lot — its annual charge outside a billed cycle. */
  chargeMillimes: number;
  /** Null outside a billed cycle (nothing is paid in a draft). */
  paidMillimes: number | null;
  status: Status | null;
  /** Still owed on the lot's charges of earlier cycles. */
  earlierMillimes: number;
  edit: EditableLot;
}

type Option = { id: string; name: string };

/** A lot code read as a floor: one letter, the floor's digit, the door ("A21" = floor 2). */
const FLOOR = /^[A-Za-z](\d)(\d{1,2})$/;
const floorOf = (code: string) => {
  const m = code.match(FLOOR);
  return m ? Number(m[1]) : null;
};

/**
 * The lots as a plan of the residence: each bloc whose codes give floors
 * (A11…A52) stands as a column, floor by floor from the top; the others
 * (shops, common parts) lie in rows underneath. A lot is a card — paid, partly
 * paid or not, and whether it still owes an earlier cycle. Search and the
 * status filter fade what does not match, so the building keeps its shape;
 * a card opens the lot's panel.
 */
export function LotsBoard({
  items,
  blocs,
  billed,
  residenceId,
  canEdit,
  canCollect,
  owners,
  paymentLots,
}: {
  items: LotItem[];
  blocs: Option[];
  billed: boolean;
  residenceId: string;
  canEdit: boolean;
  canCollect: boolean;
  owners: Option[];
  paymentLots: OutstandingLot[];
}) {
  const { t } = useI18n();
  const { code: currency } = useCurrency();
  const [status, setStatus] = useState<Status | "ALL">("ALL");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  const q = fold(query.trim());
  const matches = (i: LotItem) =>
    (status === "ALL" || i.status === status) && (!q || fold(i.code).includes(q) || (!!i.ownerName && fold(i.ownerName).includes(q)));
  const count = (s: Status) => items.filter((i) => i.status === s).length;
  const sum = (list: LotItem[], pick: (i: LotItem) => number) => list.reduce((n, i) => n + pick(i), 0);

  const groups = blocs
    .map((b) => ({ bloc: b, lots: items.filter((i) => i.blocId === b.id) }))
    .filter((g) => g.lots.length > 0);
  const towers = groups.filter((g) => g.lots.every((l) => floorOf(l.code) !== null));
  const rows = groups.filter((g) => !towers.includes(g));
  const opened = items.find((i) => i.id === openId) ?? null;

  if (items.length === 0) return <EmptyState text={t.noMatch} />;

  const head = (name: string, lots: LotItem[]) => {
    const due = sum(lots, (l) => l.chargeMillimes);
    const paid = sum(lots, (l) => l.paidMillimes ?? 0);
    return (
      <div className="plan-head">
        <div className="flex min-w-0 flex-col">
          <b className="truncate text-[15px] font-semibold">{name}</b>
          <span className="text-xs text-muted">
            {lots.length} {t.lotsWord}
            {billed && ` · ${interpolate(t.leftShort, { amount: formatAmount(due - paid, currency) })}`}
          </span>
        </div>
        {billed && <span className="num text-[20px] font-semibold tracking-tight">{percent(paid, due)} %</span>}
      </div>
    );
  };

  const card = (lot: LotItem) => {
    const left = lot.chargeMillimes - (lot.paidMillimes ?? 0);
    return (
      <button
        key={lot.id}
        type="button"
        className="plan-lot"
        data-status={billed ? (lot.status ?? "UNPAID") : "NONE"}
        data-earlier={lot.earlierMillimes > 0 || undefined}
        data-dim={!matches(lot) || undefined}
        aria-current={lot.id === openId || undefined}
        title={[
          lot.code,
          lot.ownerName ?? t.noOwnerLabel,
          billed ? `${t.colRemaining} ${formatAmount(left, currency)}` : formatAmount(lot.chargeMillimes, currency),
        ].join(" · ")}
        onClick={() => setOpenId(lot.id)}
      >
        <span className="plan-lot-code">{lot.code.replace(/^Commerce /, "Com. ")}</span>
        <span className="plan-lot-owner">{shortName(lot.ownerName) ?? t.noOwnerLabel}</span>
        <span className="plan-lot-amount num">
          {!billed ? formatMoney(lot.chargeMillimes, currency) : left > 0 ? formatMoney(left, currency) : t.statusPAID}
        </span>
      </button>
    );
  };

  return (
    <>
      <div className="toolbar">
        <SearchField value={query} onChange={setQuery} placeholder={t.searchLots} />
        {billed && (
          <FilterChips
            label={t.filterStatus}
            value={status}
            onChange={setStatus}
            options={[
              { key: "ALL", label: t.filterAll, count: items.length },
              { key: "PAID", label: t.paidPlural, count: count("PAID") },
              { key: "PARTIAL", label: t.partialPlural, count: count("PARTIAL") },
              { key: "UNPAID", label: t.unpaidPlural, count: count("UNPAID") },
            ]}
          />
        )}
        {billed && (
          <div className="ml-auto hidden flex-wrap gap-3.5 lg:flex">
            <span className="legend">
              <i className="plan-key" data-status="PAID" />
              {t.statusPAID}
            </span>
            <span className="legend">
              <i className="plan-key" data-status="PARTIAL" />
              {t.statusPARTIAL}
            </span>
            <span className="legend">
              <i className="plan-key" data-status="UNPAID" />
              {t.statusUNPAID}
            </span>
            <span className="legend">
              <i className="plan-key" data-earlier="true" />
              {t.owesEarlier}
            </span>
          </div>
        )}
      </div>

      {towers.length > 0 && (
        <div className="plan-towers">
          {towers.map(({ bloc, lots }) => {
            const floors = [...new Set(lots.map((l) => floorOf(l.code)!))].sort((a, b) => b - a);
            const width = Math.max(...floors.map((f) => lots.filter((l) => floorOf(l.code) === f).length));
            return (
              <section key={bloc.id} className="plan-bloc" aria-label={bloc.name}>
                {head(bloc.name, lots)}
                <div className="flex flex-col gap-1.5 p-3">
                  {floors.map((f) => (
                    <div key={f} className="plan-floor">
                      <span className="plan-floor-n" title={interpolate(t.floorN, { n: f })}>
                        {f}
                      </span>
                      <div className="plan-units" style={{ gridTemplateColumns: `repeat(${width}, minmax(0, 1fr))` }}>
                        {lots
                          .filter((l) => floorOf(l.code) === f)
                          .sort((a, b) => a.code.localeCompare(b.code, "fr", { numeric: true }))
                          .map(card)}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {rows.map(({ bloc, lots }) => (
        <section key={bloc.id} className="plan-bloc" aria-label={bloc.name}>
          {head(bloc.name, lots)}
          <div className="plan-units p-3" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(124px, 1fr))` }}>
            {lots.map(card)}
          </div>
        </section>
      ))}

      {opened && (
        <Modal title={opened.code} subtitle={opened.blocName} onClose={() => setOpenId(null)}>
          <LotPanel
            lot={opened}
            billed={billed}
            residenceId={residenceId}
            canEdit={canEdit}
            canCollect={canCollect}
            blocs={blocs}
            owners={owners}
            paymentLots={paymentLots}
          />
        </Modal>
      )}
    </>
  );
}

/** The lot's panel: owners, what it is billed and owes, earlier cycles, and what can be done. */
function LotPanel({
  lot,
  billed,
  residenceId,
  canEdit,
  canCollect,
  blocs,
  owners,
  paymentLots,
}: {
  lot: LotItem;
  billed: boolean;
  residenceId: string;
  canEdit: boolean;
  canCollect: boolean;
  blocs: Option[];
  owners: Option[];
  paymentLots: OutstandingLot[];
}) {
  const { t } = useI18n();
  const { code: currency } = useCurrency();
  const left = lot.chargeMillimes - (lot.paidMillimes ?? 0);
  const names = lot.ownerName ? lot.ownerName.split(" & ") : [];
  return (
    <div className="flex flex-col gap-6">
      {billed && lot.status && (
        <span>
          <Badge tone={TONE[lot.status]}>{t[`status${lot.status}`]}</Badge>
        </span>
      )}
      <div className="flex flex-col gap-2.5">
        <span className="text-xs font-medium text-muted">{names.length > 1 ? t.coOwners : t.colOwner}</span>
        {names.length === 0 ? (
          <span className="text-sm text-muted">{t.noOwnerLabel}</span>
        ) : (
          names.map((n) => (
            <span key={n} className="flex items-center gap-2.5">
              <span className="avatar avatar-sm">{initials(n)}</span>
              <span className="font-medium">{n}</span>
            </span>
          ))
        )}
      </div>
      <div className="grid grid-cols-3 gap-2">
        <Figure label={billed ? t.colCharge : t.annualTotal} value={formatMoney(lot.chargeMillimes, currency)} />
        {billed && <Figure label={t.colPaid} value={formatMoney(lot.paidMillimes ?? 0, currency)} tone="pos" />}
        {billed && <Figure label={t.colRemaining} value={formatMoney(left, currency)} tone={left > 0 ? "neg" : undefined} />}
      </div>
      {lot.earlierMillimes > 0 && (
        <p className="note" style={{ background: "var(--warn-soft)" }}>
          {interpolate(t.earlierUnpaid, { amount: formatAmount(lot.earlierMillimes, currency) })}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {canCollect && billed && left + lot.earlierMillimes > 0 && (
          <PaymentButton
            residenceId={residenceId}
            lots={paymentLots}
            lotId={lot.id}
            label={`${t.collect} ${formatAmount(left + lot.earlierMillimes, currency)}`}
          />
        )}
        {canEdit && <LotRowActions residenceId={residenceId} blocs={blocs} owners={owners} lot={lot.edit} />}
      </div>
    </div>
  );
}

function Figure({ label, value, tone }: { label: string; value: string; tone?: "pos" | "neg" }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-[10px] bg-[var(--track)] px-3 py-2.5">
      <span className="text-xs text-muted">{label}</span>
      <b className={`num text-[15px] font-semibold ${tone === "pos" ? "text-pos" : tone === "neg" ? "text-neg" : ""}`}>{value}</b>
    </div>
  );
}

/** "Leila Mansour" → "L. Mansour"; a company or co-owners keep their first name shown. */
function shortName(name: string | null): string | null {
  if (!name) return null;
  const [first, ...rest] = name.split(" & ");
  const words = first.split(" ");
  const short = words.length > 1 && /^[A-ZÀ-Ý][a-zà-ÿ]/.test(words[0]) && !/^(SARL|SA|SUARL|Société)$/i.test(words[0])
    ? `${words[0][0]}. ${words.slice(1).join(" ")}`
    : first;
  return rest.length ? `${short} +${rest.length}` : short;
}

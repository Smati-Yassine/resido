"use client";

import { useState } from "react";
import { Badge, EmptyState, type BadgeTone } from "@/components/ui/Display";
import { useI18n } from "@/components/ui/I18nProvider";
import { useCurrency } from "@/components/ui/CurrencyProvider";
import { FilterChips, SearchField } from "@/components/ui/Filters";
import { Icon } from "@/components/ui/Icon";
import { OwnerRowActions, type LotChoice } from "@/components/workspace/OwnerModals";
import { PaymentButton, type OutstandingLot } from "@/components/workspace/PaymentModal";
import { formatAmount, formatMoney, initials } from "@/lib/format";
import { fold } from "@/lib/text";
import { interpolate } from "@/lib/i18n/dictionaries";

type LotStatus = "PAID" | "PARTIAL" | "UNPAID" | "NONE";
const TONE: Record<Exclude<LotStatus, "NONE">, BadgeTone> = { PAID: "paid", PARTIAL: "partial", UNPAID: "unpaid" };

export interface OwnerLot {
  id: string;
  code: string;
  bloc: string;
  status: LotStatus;
  /** The lot's other owners (co-ownership), by name. */
  coOwners: string[];
}

/** One owner as the page shows them for the cycle on screen. */
export interface OwnerItem {
  id: string;
  name: string;
  phone: string | null;
  lots: OwnerLot[];
  chargedMillimes: number;
  paidMillimes: number;
  /** Still owed on their lots' charges of earlier cycles. */
  earlierMillimes: number;
}

type Filter = "ALL" | "OWING" | "CLEAR";

/**
 * The owners as a list and a sheet: on the left everyone (who owes most first
 * while a cycle is billed), searchable and filtered; on the right the one
 * picked — contact, what they are billed and owe, their lots, and what can be
 * done. The lots nobody owns yet close the list. A phone shows the list, and
 * the sheet under it.
 */
export function OwnersBoard({
  owners,
  unassigned,
  billed,
  residenceId,
  canManage,
  canCollect,
  choices,
  paymentLots,
}: {
  owners: OwnerItem[];
  unassigned: OwnerLot[];
  billed: boolean;
  residenceId: string;
  canManage: boolean;
  canCollect: boolean;
  choices: LotChoice[];
  paymentLots: OutstandingLot[];
}) {
  const { t } = useI18n();
  const { code: currency } = useCurrency();
  const [filter, setFilter] = useState<Filter>("ALL");
  const [query, setQuery] = useState("");
  const [pickedId, setPickedId] = useState<string | null>(null);

  const due = (o: OwnerItem) => o.chargedMillimes - o.paidMillimes;
  const owing = owners.filter((o) => due(o) > 0);
  const q = fold(query.trim());
  const shown = owners.filter(
    (o) =>
      (filter === "ALL" || (filter === "OWING" ? due(o) > 0 : due(o) <= 0)) &&
      (!q || fold(o.name).includes(q) || (o.phone ?? "").replace(/\s/g, "").includes(q.replace(/\s/g, "")) || o.lots.some((l) => fold(l.code).includes(q))),
  );
  const picked = shown.find((o) => o.id === pickedId) ?? shown[0] ?? null;

  if (owners.length === 0) return <EmptyState text={t.noOwnersText} title={t.noOwnersTitle} />;

  return (
    <div className="owners">
      <div className="owners-list">
        <div className="flex flex-col gap-2.5 border-b border-line p-3.5">
          <SearchField value={query} onChange={setQuery} placeholder={t.searchOwners} />
          {billed && (
            <FilterChips
              label={t.filterStatus}
              value={filter}
              onChange={setFilter}
              options={[
                { key: "ALL", label: t.filterAll, count: owners.length },
                { key: "OWING", label: t.ownersOwing, count: owing.length },
                { key: "CLEAR", label: t.upToDate, count: owners.length - owing.length },
              ]}
            />
          )}
        </div>
        <div className="owners-scroll">
          {shown.length === 0 ? (
            <p className="p-5 text-sm text-muted">{t.noMatch}</p>
          ) : (
            shown.map((o) => {
              const left = due(o);
              return (
                <button
                  key={o.id}
                  type="button"
                  className="owners-item"
                  aria-current={picked?.id === o.id || undefined}
                  onClick={() => setPickedId(o.id)}
                >
                  <span className="avatar avatar-sm">{initials(o.name)}</span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-medium">{o.name}</span>
                    <span className="truncate font-mono text-[11.5px] text-muted">
                      {o.lots.map((l) => l.code).join(" · ") || t.ownerNoLots}
                    </span>
                  </span>
                  {billed &&
                    (left > 0 ? (
                      <span className="num text-[13px] font-semibold">{formatMoney(left, currency)}</span>
                    ) : (
                      o.lots.length > 0 && <Badge tone="paid">{t.upToDate}</Badge>
                    ))}
                </button>
              );
            })
          )}
          {unassigned.length > 0 && (
            <p className="p-3.5 text-[12.5px] text-muted">
              {interpolate(t.unassignedLine, { count: unassigned.length })}{" "}
              <span className="font-mono">{unassigned.map((l) => l.code).join(", ")}</span>
            </p>
          )}
        </div>
      </div>

      <div className="owners-sheet">
        {picked && (
          <OwnerSheet
            owner={picked}
            billed={billed}
            residenceId={residenceId}
            canManage={canManage}
            canCollect={canCollect}
            choices={choices}
            paymentLots={paymentLots}
          />
        )}
      </div>
    </div>
  );
}

function OwnerSheet({
  owner,
  billed,
  residenceId,
  canManage,
  canCollect,
  choices,
  paymentLots,
}: {
  owner: OwnerItem;
  billed: boolean;
  residenceId: string;
  canManage: boolean;
  canCollect: boolean;
  choices: LotChoice[];
  paymentLots: OutstandingLot[];
}) {
  const { t } = useI18n();
  const { code: currency } = useCurrency();
  const left = owner.chargedMillimes - owner.paidMillimes;
  // "Collect" starts from their first lot still owing (this cycle or an earlier one).
  const owingLot = owner.lots.find((l) => paymentLots.some((p) => p.lotId === l.id && p.remainingMillimes > 0));
  return (
    <div key={owner.id} className="flex flex-col">
      <div className="flex flex-wrap items-center gap-4 border-b border-line px-6 py-5">
        <span className="avatar h-12 w-12 text-[15px]">{initials(owner.name)}</span>
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className="truncate text-[20px] font-semibold tracking-tight">{owner.name}</h2>
          <span className="num text-[13px] text-muted">
            {owner.phone ?? t.noPhone} · {interpolate(t.lotsCount, { count: owner.lots.length })}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {owner.phone && (
            <a className="btn btn-ghost" href={`tel:${owner.phone.replace(/\s/g, "")}`}>
              <Icon name="phone" size={15} />
              {t.call}
            </a>
          )}
          {canManage && (
            <OwnerRowActions
              residenceId={residenceId}
              lots={choices}
              owner={{ id: owner.id, name: owner.name, phone: owner.phone, lotIds: owner.lots.map((l) => l.id) }}
            />
          )}
          {canCollect && billed && owingLot && (
            <PaymentButton residenceId={residenceId} lots={paymentLots} lotId={owingLot.id} label={t.collect} />
          )}
        </div>
      </div>
      <div className="flex flex-col gap-6 px-6 py-5">
        {billed && (
          <div className="grid grid-cols-3 gap-2.5">
            <Figure label={t.colCharge} value={formatMoney(owner.chargedMillimes, currency)} />
            <Figure label={t.colPaid} value={formatMoney(owner.paidMillimes, currency)} tone="pos" />
            <Figure label={t.colDue} value={formatMoney(Math.max(0, left), currency)} tone={left > 0 ? "neg" : undefined} />
          </div>
        )}
        {owner.earlierMillimes > 0 && (
          <p className="note" style={{ background: "var(--warn-soft)" }}>
            {interpolate(t.earlierUnpaid, { amount: formatAmount(owner.earlierMillimes, currency) })}
          </p>
        )}
        <div className="flex flex-col">
          <span className="mb-1 text-xs font-medium text-muted">{t.lots}</span>
          {owner.lots.length === 0 ? (
            <span className="py-2 text-sm text-muted">{t.ownerNoLots}</span>
          ) : (
            owner.lots.map((l) => (
              <div key={l.id} className="flex items-center justify-between gap-3 border-t border-line py-2.5 first:border-t-0">
                <span className="flex min-w-0 flex-col">
                  <span>
                    <b className="font-mono font-semibold">{l.code}</b> <span className="text-muted">· {l.bloc}</span>
                  </span>
                  {l.coOwners.length > 0 && (
                    <span className="truncate text-xs text-muted">{interpolate(t.sharedWith, { name: l.coOwners.join(" & ") })}</span>
                  )}
                </span>
                {l.status !== "NONE" && <Badge tone={TONE[l.status]}>{t[`status${l.status}`]}</Badge>}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function Figure({ label, value, tone }: { label: string; value: string; tone?: "pos" | "neg" }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-[10px] bg-[var(--track)] px-3.5 py-3">
      <span className="text-xs text-muted">{label}</span>
      <b className={`num text-[17px] font-semibold tracking-tight ${tone === "pos" ? "text-pos" : tone === "neg" ? "text-neg" : ""}`}>
        {value}
      </b>
    </div>
  );
}

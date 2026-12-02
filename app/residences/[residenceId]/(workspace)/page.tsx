import type { Metadata } from "next";
import Link from "next/link";
import { loadWorkspace, lotRowsFor, activeLotsFor, loadResidence } from "@/lib/workspace";
import { currencySymbol } from "@/lib/currency";
import { getDictionary } from "@/lib/i18n/server";
import { interpolate } from "@/lib/i18n/dictionaries";
import { formatAmount, formatDate, formatDateTime, formatMoney, formatMonthShort, initials, percent } from "@/lib/format";
import { cycleRange } from "@/lib/cycle-view";
import { paymentLots } from "@/lib/lot-rows";
import { computeAllTreasuries } from "@/lib/domain/cycles/service";
import { getExpenseMonths, totalsFromLotRows } from "@/lib/domain/overview/service";
import { collectionCurve, incomeInCycle } from "@/lib/domain/overview/finance";
import * as payments from "@/lib/domain/payments/service";
import { listAuditLog } from "@/lib/audit/log";
import { describeAuditEntry } from "@/lib/audit/describe";
import { findUsersByIds } from "@/lib/domain/users/service";
import { PageHeader } from "@/components/ui/Display";
import { ClosedBanner, DraftCycle, NoCycle } from "@/components/workspace/CycleState";
import { PaymentButton } from "@/components/workspace/PaymentModal";
import { ExpenseButton } from "@/components/workspace/ExpenseModal";
import { SetupGuide } from "@/components/workspace/SetupGuide";
import { PrintButton } from "@/components/print/PrintButton";
import { ExportButton } from "@/components/print/ExportButton";
import { exportHrefs } from "@/lib/export/docs";
import { TrendChart } from "@/components/charts/TrendChart";
import { Icon } from "@/components/ui/Icon";
import * as buildings from "@/lib/domain/buildings/service";
/** The tab's title: the page, then the residence ("Encaissements — Résidence Démo · Résido"). */
export async function generateMetadata({ params }: PageProps<"/residences/[residenceId]">): Promise<Metadata> {
  const { residenceId: key } = await params;
  const [{ residence }, { t }] = await Promise.all([loadResidence(key), getDictionary()]);
  return { title: `${t.dashboard} — ${residence.name}` };
}

export default async function DashboardPage({ params, searchParams }: PageProps<"/residences/[residenceId]">) {
  const { session, residenceId, residence, cycle, cycles, currency, can, base, href } = await loadWorkspace(
    params,
    searchParams,
  );
  const { t, locale } = await getDictionary();

  // Until a first cycle opens, the dashboard walks a new residence through its setup.
  if (cycles.every((c) => c.status === "DRAFT")) {
    const [blocResult, lotResult] = await Promise.all([
      buildings.listBuildings(session, residenceId),
      activeLotsFor(session, residenceId),
    ]);
    const lotList = lotResult.ok ? lotResult.data : [];
    return (
      <>
        <PageHeader subtitle={residence.city} title={t.dashboard} />
        <SetupGuide
          t={t}
          base={base}
          residenceId={residenceId}
          counts={{
            blocs: blocResult.ok ? blocResult.data.length : 0,
            lots: lotList.length,
            assigned: lotList.filter((l) => l.ownerIds.length > 0).length,
          }}
          draft={cycles[0] ?? null}
          can={{
            lots: can("lots:*"),
            owners: can("owners:*"),
            cycles: can("cycles:manage"),
          }}
        />
      </>
    );
  }
  if (!cycle) return <NoCycle residenceId={residenceId} base={base} t={t} canCreate={can("cycles:manage")} />;
  if (cycle.status === "DRAFT") return <DraftCycle base={base} cycle={cycle} t={t} />;

  const previous = cycles.find((c) => c.id === cycle.previousCycleId && c.status !== "DRAFT") ?? null;
  const [rows, paymentResult, months, treasuries, previousPayments, activity] = await Promise.all([
    lotRowsFor(session, residenceId, cycle.id),
    payments.listPaymentsForCycle(session, residenceId, cycle.id),
    getExpenseMonths(session, residenceId, cycle.id),
    computeAllTreasuries(residenceId),
    previous ? payments.listPaymentsForCycle(session, residenceId, previous.id) : Promise.resolve(null),
    listAuditLog(residenceId, 6),
  ]);
  const people = new Map(
    (await findUsersByIds([...new Set(activity.map((e) => e.actorUserId))])).map((u) => [u.id, u.name]),
  );

  const totals = totalsFromLotRows(rows);
  const treasury = treasuries.get(cycle.id)!;
  const paymentList = paymentResult.ok ? paymentResult.data : [];
  const expenseList = months.flatMap((m) => m.items);
  const rate = percent(totals.collectedMillimes, totals.expectedMillimes);
  const money = (millimes: number) => formatAmount(millimes, currency);
  const earlierOwed = rows.reduce((n, r) => n + r.earlierCharges.reduce((m, a) => m + a.remainingMillimes, 0), 0);

  // The curve runs from the cycle's start to its end — or to today while it has none.
  const now = new Date();
  const end = cycle.endDate ?? now;
  const running = now.getTime() > cycle.startDate.getTime() && now.getTime() < end.getTime();
  const shownEnd = running ? now : end;

  // The cycle before, at the same point: while this one runs, the previous one
  // is cut as far into it as this one has gone — a half-year against a full
  // year would say nothing. A finished cycle compares with the whole previous one.
  const elapsed = shownEnd.getTime() - cycle.startDate.getTime();
  const cutoff = previous && cycle.status === "OPEN" ? new Date(previous.startDate.getTime() + elapsed) : null;
  const curve = collectionCurve(paymentList, cycle.id, cycle.startDate, shownEnd);
  const shift = previous ? cycle.startDate.getTime() - previous.startDate.getTime() : 0;
  const previousCurve =
    previous && previousPayments?.ok
      ? collectionCurve(previousPayments.data, previous.id, previous.startDate, cutoff ?? previous.endDate ?? end)
      : null;
  const days = curve.slice(1, -1).map((p, i) => ({ t: p.date.getTime(), amount: p.cumulativeMillimes - curve[i].cumulativeMillimes }));
  const biggest = Math.max(1, ...days.map((d) => d.amount));
  const ticks: { t: number; label: string }[] = [];
  for (let d = new Date(Date.UTC(cycle.startDate.getUTCFullYear(), cycle.startDate.getUTCMonth(), 1)); d <= shownEnd; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) {
    if (d >= cycle.startDate) ticks.push({ t: d.getTime(), label: formatMonthShort(d.toISOString().slice(0, 7), locale) });
  }
  const collected = curve[curve.length - 1]?.cumulativeMillimes ?? 0;

  // Since when the treasury is below zero: every movement of the cycle, in order.
  const moves = [
    ...paymentList.map((p) => ({ date: p.date, amount: incomeInCycle(p, cycle.id) })),
    ...expenseList.map((e) => ({ date: e.date, amount: -e.amountMillimes })),
  ].sort((a, b) => a.date.getTime() - b.date.getTime() || b.amount - a.amount);
  let running$ = treasury.openingBalanceMillimes;
  let negativeSince: Date | null = null;
  for (const m of moves) {
    const before = running$;
    running$ += m.amount;
    if (before >= 0 && running$ < 0) negativeSince = m.date;
    if (running$ >= 0) negativeSince = null;
  }
  const lastPayment = paymentList.reduce<Date | null>((d, p) => (!d || p.date > d ? p.date : d), null);

  // Who to chase: what each lot still owes, earlier cycles included.
  const owes = (r: (typeof rows)[number]) =>
    r.dueMillimes - r.paidMillimes + r.earlierCharges.reduce((n, a) => n + a.remainingMillimes, 0);
  const chase = rows.filter((r) => owes(r) > 0).sort((a, b) => owes(b) - owes(a)).slice(0, 6);
  const lots = paymentLots(rows);
  const canCollect = can("payments:create");

  return (
    <>
      <ClosedBanner cycle={cycle} t={t} />
      <PageHeader
        title={t.dashboard}
        subtitle={`${cycleRange(cycle, t)} · ${interpolate(t.asOf, { date: formatDate(shownEnd) })}`}
        // A closed cycle stays correctable, so the buttons stay too.
        actions={
          <>
            <PrintButton href={href("/print/report")} label={t.printAll} document={t.docReport} />
            <ExportButton current="report" hrefs={exportHrefs(href)} />
            {can("expenses:create") && <ExpenseButton residenceId={residenceId} variant="ghost" />}
            {canCollect && <PaymentButton residenceId={residenceId} lots={lots} label={t.addPayment} />}
          </>
        }
      />

      {treasury.closingBalanceMillimes < 0 && negativeSince && (
        <div className="note" style={{ background: "var(--danger-soft)" }}>
          <span className="text-danger">
            <Icon name="alert" size={16} />
          </span>
          <span className="flex-1">
            {interpolate(t.treasuryNegative, { date: formatDate(negativeSince) })}{" "}
            {lastPayment && interpolate(t.lastPaymentOn, { date: formatDate(lastPayment) })}
          </span>
          <Link href={href("/finances")} className="btn btn-link">
            {t.finances} →
          </Link>
        </div>
      )}

      <section className="card strip" aria-label={t.dashCollection}>
        <div>
          <span className="strip-label">{t.kpiCollected}</span>
          <span className="strip-value">
            {formatMoney(treasury.incomeMillimes, currency)}
            <small>{currencySymbol(currency)}</small>
          </span>
          <div className="bar my-1">
            <div className="bar-fill" style={{ width: `${rate}%` }} />
          </div>
          <span className="strip-foot">{interpolate(t.ofBilled, { rate, amount: money(totals.expectedMillimes) })}</span>
        </div>
        <div>
          <span className="strip-label">{t.kpiOutstanding}</span>
          <span className="strip-value">
            {formatMoney(totals.outstandingMillimes, currency)}
            <small>{currencySymbol(currency)}</small>
          </span>
          <span className="strip-foot">{interpolate(t.lotsConcerned, { count: totals.partial + totals.unpaid })}</span>
          {earlierOwed > 0 && (
            <span className="strip-foot" style={{ color: "var(--warn-ink)" }}>
              {interpolate(t.owedEarlier, { amount: money(earlierOwed) })}
            </span>
          )}
        </div>
        <div>
          <span className="strip-label">{t.kpiSpent}</span>
          <span className="strip-value">
            {formatMoney(treasury.expenseMillimes, currency)}
            <small>{currencySymbol(currency)}</small>
          </span>
          <span className="strip-foot">{interpolate(t.expensesCount, { count: expenseList.length })}</span>
        </div>
        <Link href={href("/finances")} className="no-underline text-ink hover:bg-[var(--row-hover)]">
          <span className="strip-label">{cycle.status === "CLOSED" ? t.closingBalance : t.kpiBalance}</span>
          <span className={`strip-value ${treasury.closingBalanceMillimes < 0 ? "text-neg" : ""}`}>
            {formatMoney(treasury.closingBalanceMillimes, currency)}
            <small>{currencySymbol(currency)}</small>
          </span>
          <span className="strip-foot">{interpolate(t.startShort, { amount: money(treasury.openingBalanceMillimes) })}</span>
        </Link>
      </section>

      <section className="card">
        <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-4">
          <div className="flex flex-col gap-1">
            <h2 className="h-card">{t.curveTitle}</h2>
            <p className="subtle">
              {previousCurve ? interpolate(t.curveHintCompare, { name: previous!.name }) : t.curveHint}
            </p>
          </div>
          <div className="flex gap-3.5">
            <span className="legend">
              <i style={{ background: "var(--chart-1)" }} />
              {cycle.name}
            </span>
            {previousCurve && (
              <span className="legend">
                <i style={{ background: "var(--chart-3)" }} />
                {previous!.name}
              </span>
            )}
            <span className="legend">
              <i className="legend-dash" />
              {t.curveTarget}
            </span>
          </div>
        </div>
        <div className="px-5 pb-3 pt-3">
          <TrendChart
            start={cycle.startDate.getTime()}
            end={shownEnd.getTime()}
            main={curve.map((p) => ({ t: p.date.getTime(), v: p.cumulativeMillimes }))}
            compare={previousCurve?.map((p) => ({ t: p.date.getTime() + shift, v: p.cumulativeMillimes }))}
            reference={{ value: totals.expectedMillimes, label: `${t.curveTarget} · ${money(totals.expectedMillimes)}` }}
            markers={days.map((d) => ({ t: d.t, size: d.amount / biggest }))}
            ticks={ticks}
            labels={{ main: cycle.name, compare: previous ? interpolate(t.sameTimeLast, { name: previous.name }) : undefined }}
            currency={currency}
            ariaLabel={`${t.curveTitle} : ${money(collected)} · ${rate} %`}
            endLabel={`${money(collected)} · ${percent(collected, totals.expectedMillimes)} %`}
          />
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <section className="card overflow-hidden">
          <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-4">
            <div className="flex flex-col gap-1">
              <h2 className="h-card">{t.toFollow}</h2>
              <p className="subtle">{t.toFollowHint}</p>
            </div>
            <Link href={href("/property/lots")} className="btn btn-link">
              {t.seeLots}
            </Link>
          </div>
          {chase.length === 0 ? (
            <p className="list-row text-sm text-muted">{t.noDebt}</p>
          ) : (
            chase.map((r) => (
              <div key={r.assessmentId} className="list-row">
                <span className="avatar avatar-sm">{initials(r.ownerName ?? "—")}</span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium">{r.ownerName ?? t.noOwnerLabel}</span>
                  <span className="truncate text-xs text-muted">
                    <span className="font-mono">{r.code}</span> · {r.blocName}
                  </span>
                </span>
                {r.earlierCharges.some((a) => a.remainingMillimes > 0) && (
                  <span className="text-xs font-medium" style={{ color: "var(--warn-ink)" }}>
                    {t.earlierTag}
                  </span>
                )}
                <b className="num w-28 text-right font-semibold">{money(owes(r))}</b>
                {canCollect && (
                  <PaymentButton
                    residenceId={residenceId}
                    lots={lots}
                    lotId={r.lotId}
                    label={t.collect}
                    className="btn btn-ghost btn-sm"
                  />
                )}
              </div>
            ))
          )}
        </section>

        <section className="card overflow-hidden">
          <div className="flex items-center justify-between px-5 pb-3 pt-4">
            <h2 className="h-card">{t.recentActivity}</h2>
            <Link href={href("/settings/journal")} className="btn btn-link">
              {t.seeJournal}
            </Link>
          </div>
          {activity.length === 0 ? (
            <p className="list-row text-sm text-muted">{t.noActivity}</p>
          ) : (
            activity.map((entry) => (
              <div key={entry.id} className="list-row items-start">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--line-2)]" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13.5px]">{t[`audit${entry.action}`]}</span>
                  <span className="block truncate text-xs text-muted">{describeAuditEntry(entry, t, currency)}</span>
                  <span className="block text-[11px] text-muted">
                    {people.get(entry.actorUserId) ?? t.someone} · {formatDateTime(entry.createdAt, locale)}
                  </span>
                </span>
              </div>
            ))
          )}
        </section>
      </div>
    </>
  );
}


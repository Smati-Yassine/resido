import type { Metadata } from "next";
import Link from "next/link";
import { loadWorkspace, lotRowsFor, tabFromPath, loadResidence } from "@/lib/workspace";
import { getDictionary } from "@/lib/i18n/server";
import { cycleRange } from "@/lib/cycle-view";
import { paymentLots } from "@/lib/lot-rows";
import { computeAllTreasuries } from "@/lib/domain/cycles/service";
import { getExpenseMonths } from "@/lib/domain/overview/service";
import { incomeByMethod, monthlyFlows } from "@/lib/domain/overview/finance";
import * as payments from "@/lib/domain/payments/service";
import { PageHeader } from "@/components/ui/Display";
import { ClosedBanner, DraftCycle, NoCycle } from "@/components/workspace/CycleState";
import { PaymentButton } from "@/components/workspace/PaymentModal";
import { ExpenseButton } from "@/components/workspace/ExpenseModal";
import { TreasuryLedger } from "@/components/finances/TreasuryLedger";
import { FinanceOverview } from "@/components/finances/FinanceOverview";
import { PaymentsTable } from "@/components/finances/PaymentsTable";
import { ExpensesTable } from "@/components/finances/ExpensesTable";
import { PrintButton } from "@/components/print/PrintButton";
import { ExportButton } from "@/components/print/ExportButton";
import { exportHrefs } from "@/lib/export/docs";

const TABS = ["overview", "payments", "expenses"] as const;
type Tab = (typeof TABS)[number];

/** The tab's title: the page, then the residence ("Encaissements — Résidence Démo · Résido"). */
export async function generateMetadata({
  params,
}: PageProps<"/residences/[residenceId]/finances/[[...tab]]">): Promise<Metadata> {
  const { residenceId: key, tab } = await params;
  const [{ residence }, { t }] = await Promise.all([loadResidence(key), getDictionary()]);
  const label = ({ payments: t.payments, expenses: t.expenses } as Record<string, string>)[tab?.[0] ?? ""] ?? t.finances;
  return { title: `${label} — ${residence.name}` };
}

/**
 * Payments, expenses and the treasury they add up to, on one page: the
 * overview at /finances, then one tab per list — /finances/payments,
 * /finances/expenses.
 */
export default async function FinancesPage({
  params,
  searchParams,
}: PageProps<"/residences/[residenceId]/finances/[[...tab]]">) {
  const { session, residenceId, cycle, cycles, currency, can, base, href } = await loadWorkspace(params, searchParams);
  const tabHref = (key: Tab) => href(key === "overview" ? "/finances" : `/finances/${key}`);
  const tab = tabFromPath((await params).tab, TABS, (await searchParams).tab, tabHref);
  const { t, locale } = await getDictionary();
  if (!cycle) return <NoCycle residenceId={residenceId} base={base} t={t} canCreate={can("cycles:manage")} />;
  if (cycle.status === "DRAFT") return <DraftCycle base={base} cycle={cycle} t={t} />;

  const previous = cycles.find((c) => c.id === cycle.previousCycleId);
  const comparable = previous && previous.status !== "DRAFT" && tab === "overview" ? previous : null;
  const [rows, paymentResult, months, treasuries, previousPayments, previousMonths] = await Promise.all([
    lotRowsFor(session, residenceId, cycle.id),
    payments.listPaymentsForCycle(session, residenceId, cycle.id),
    getExpenseMonths(session, residenceId, cycle.id),
    computeAllTreasuries(residenceId),
    comparable ? payments.listPaymentsForCycle(session, residenceId, comparable.id) : Promise.resolve(null),
    comparable ? getExpenseMonths(session, residenceId, comparable.id) : Promise.resolve(null),
  ]);
  const treasury = treasuries.get(cycle.id)!;
  // The treasury curve runs to today while the cycle runs, to its end once over.
  const now = new Date();
  const curveEnd = cycle.endDate && cycle.endDate.getTime() < now.getTime() ? cycle.endDate : now;
  const paymentList = paymentResult.ok ? paymentResult.data : [];
  const expenses = months.flatMap((m) => m.items);
  const lots = paymentLots(rows);

  const counts: Record<Tab, number | null> = {
    overview: null,
    payments: paymentList.length,
    expenses: expenses.length,
  };
  const tabLabel: Record<Tab, string> = {
    overview: t.tabOverview,
    payments: t.payments,
    expenses: t.expenses,
  };

  return (
    <>
      <ClosedBanner cycle={cycle} t={t} />
      <PageHeader
        subtitle={cycleRange(cycle, t)}
        title={t.finances}
        // A closed cycle stays correctable, so the buttons stay too.
        actions={
          <>
            <PrintButton
              href={href(`/print/${tab === "overview" ? "finances" : tab}`)}
              label={t.print}
              document={{ overview: t.docFinances, payments: t.docPayments, expenses: t.docExpenses }[tab]}
            />
            <ExportButton current={tab === "overview" ? "finances" : tab} hrefs={exportHrefs(href)} />
            {can("expenses:create") && <ExpenseButton residenceId={residenceId} variant="ghost" />}
            {can("payments:create") && <PaymentButton residenceId={residenceId} lots={lots} />}
          </>
        }
      />
      <TreasuryLedger
        t={t}
        currency={currency}
        treasury={treasury}
        closed={cycle.status === "CLOSED"}
        edit={
          can("treasury:*")
            ? {
                residenceId,
                cycleId: cycle.id,
                previous: previous
                  ? {
                      name: previous.name,
                      closingMillimes: treasuries.get(previous.id)?.closingBalanceMillimes ?? 0,
                    }
                  : null,
              }
            : null
        }
      />
      <nav className="tabs" aria-label={t.finances}>
        {TABS.map((key) => (
          <Link key={key} href={tabHref(key)} className="tab" aria-current={key === tab ? "page" : undefined}>
            {tabLabel[key]}
            {counts[key] !== null && <span className="tab-count">{counts[key]}</span>}
          </Link>
        ))}
      </nav>

      {tab === "overview" && (
        <FinanceOverview
          t={t}
          locale={locale}
          currency={currency}
          cycleName={cycle.name}
          start={cycle.startDate}
          end={curveEnd}
          flows={monthlyFlows(paymentList, expenses, cycle.id, treasury.openingBalanceMillimes)}
          methods={incomeByMethod(paymentList, cycle.id)}
          openingMillimes={treasury.openingBalanceMillimes}
          previous={
            comparable && previousPayments?.ok && previousMonths
              ? {
                  name: comparable.name,
                  start: comparable.startDate,
                  openingMillimes: treasuries.get(comparable.id)?.openingBalanceMillimes ?? 0,
                  flows: monthlyFlows(
                    previousPayments.data,
                    previousMonths.flatMap((m) => m.items),
                    comparable.id,
                    treasuries.get(comparable.id)?.openingBalanceMillimes ?? 0,
                  ),
                }
              : null
          }
        />
      )}
      {tab === "payments" && (
        <PaymentsTable
          t={t}
          currency={currency}
          residenceId={residenceId}
          cycleId={cycle.id}
          payments={paymentList}
          rows={rows}
          lots={lots}
          canChange={can("payments:cancel")}
        />
      )}
      {tab === "expenses" && (
        <ExpensesTable
          t={t}
          locale={locale}
          currency={currency}
          residenceId={residenceId}
          months={months}
          canChange={can("expenses:cancel")}
        />
      )}
    </>
  );
}

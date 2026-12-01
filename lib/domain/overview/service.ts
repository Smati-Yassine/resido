import type { AuthorizedSession } from "@/lib/rbac/permissions";
import { requirePermission, requireOrganization } from "@/lib/rbac/permissions";
import { effectiveOwnerIds, type AssessmentStatus } from "@/lib/domain/assessments/schema";
import type { Cycle } from "@/lib/domain/cycles/schema";
import type { Expense } from "@/lib/domain/expenses/schema";
import * as assessmentsRepo from "@/lib/domain/assessments/repository";
import * as lotsRepo from "@/lib/domain/lots/repository";
import * as buildingsRepo from "@/lib/domain/buildings/repository";
import * as expensesRepo from "@/lib/domain/expenses/repository";
import * as ownersRepo from "@/lib/domain/owners/repository";
import * as cyclesRepo from "@/lib/domain/cycles/repository";
import { computeCycleTreasury, type CycleTreasury } from "@/lib/domain/cycles/service";

/**
 * Read models for the residence workspace. Every figure is derived from the
 * same assessments, payments and expenses the rest of the app writes — never
 * a separately maintained counter (docs/00-product-overview.md §5).
 */

export type LotPaymentStatus = "PAID" | "PARTIAL" | "UNPAID";

/** A charge of an earlier cycle on the same lot — what is still owed on it carries into later cycles. */
export interface ArrearsLine {
  assessmentId: string;
  cycleId: string;
  cycleName: string;
  remainingMillimes: number;
  /** Something is paid on it, not all. */
  partlyPaid: boolean;
}

export interface LotRow {
  lotId: string;
  assessmentId: string;
  code: string;
  blocId: string | null;
  blocName: string;
  /** Who owned the lot in this cycle: one owner, several (co-owned), or none. */
  ownerIds: string[];
  owners: { id: string; name: string }[];
  /** Their names, joined ("A & B"); null without an owner. */
  ownerName: string | null;
  /** This cycle's charge on the lot, and what is paid on it. */
  dueMillimes: number;
  paidMillimes: number;
  /**
   * The lot's charges in earlier cycles, oldest first — settled ones too (a
   * payment being edited may cover them); `arrearsMillimes` is what is still
   * owed on them, carried into this cycle.
   */
  arrears: ArrearsLine[];
  arrearsMillimes: number;
  /** Over this cycle's charge and the arrears: PAID once nothing is owed on either. */
  status: LotPaymentStatus;
}

/** What a lot still owes in the cycle on screen: its charge there and its arrears. */
export function owedMillimes(row: Pick<LotRow, "dueMillimes" | "paidMillimes" | "arrearsMillimes">): number {
  return row.dueMillimes - row.paidMillimes + row.arrearsMillimes;
}

function toLotStatus(status: AssessmentStatus, arrearsMillimes: number): LotPaymentStatus {
  if (status === "PAID") return arrearsMillimes > 0 ? "PARTIAL" : "PAID";
  if (status === "PARTIALLY_PAID") return "PARTIAL";
  return "UNPAID";
}

/**
 * One row per lot billed in the cycle, ordered by bloc (creation order) then
 * lot code — with what the lot left unpaid in earlier billed cycles, carried
 * over: a closed cycle's shortfall is owed again in the next, and keeps adding
 * up until paid.
 */
export async function getLotRows(
  session: AuthorizedSession,
  organizationId: string,
  cycleId: string,
): Promise<LotRow[]> {
  requireOrganization(session, organizationId);
  requirePermission(session, "lots:read");

  const [assessments, lots, blocs, owners, cycles] = await Promise.all([
    assessmentsRepo.listAssessmentsForCycle(organizationId, cycleId),
    lotsRepo.listLots(organizationId),
    buildingsRepo.listBuildings(organizationId),
    ownersRepo.listOwners(organizationId),
    cyclesRepo.listCycles(organizationId),
  ]);
  const arrearsOf = await arrearsByLot(organizationId, cycles, cycleId);
  const ownerName = new Map(owners.map((o) => [o.id, o.name]));
  const lotById = new Map(lots.map((l) => [l.id, l]));
  const blocIndex = new Map(blocs.map((b, i) => [b.id, i]));
  const blocName = new Map(blocs.map((b) => [b.id, b.name]));

  return assessments
    .filter((a) => a.status !== "CANCELLED")
    .map((a): LotRow => {
      const lot = lotById.get(a.lotId);
      const blocId = lot?.buildingId ?? null;
      // Who owned the lot in this cycle, not today.
      const ownerIds = effectiveOwnerIds(a, lot?.ownerIds ?? []);
      const owned = ownerIds.flatMap((id) => (ownerName.has(id) ? [{ id, name: ownerName.get(id)! }] : []));
      const names = owned.map((o) => o.name);
      const arrears = arrearsOf.get(a.lotId) ?? [];
      const arrearsMillimes = arrears.reduce((n, l) => n + l.remainingMillimes, 0);
      return {
        lotId: a.lotId,
        assessmentId: a.id,
        code: lot?.code ?? "?",
        blocId,
        blocName: blocId ? (blocName.get(blocId) ?? "") : "",
        ownerIds,
        owners: owned,
        ownerName: names.length ? names.join(" & ") : null,
        dueMillimes: a.amountMillimes,
        paidMillimes: a.paidMillimes,
        arrears,
        arrearsMillimes,
        status: toLotStatus(a.status, arrearsMillimes),
      };
    })
    .sort((x, y) => {
      const bx = x.blocId ? (blocIndex.get(x.blocId) ?? 0) : -1;
      const by = y.blocId ? (blocIndex.get(y.blocId) ?? 0) : -1;
      return bx - by || x.code.localeCompare(y.code, "fr", { numeric: true });
    });
}

/** Each lot's charges in the billed cycles before `cycleId`, oldest first. */
async function arrearsByLot(
  organizationId: string,
  cycles: Cycle[],
  cycleId: string,
): Promise<Map<string, ArrearsLine[]>> {
  const current = cycles.find((c) => c.id === cycleId);
  const earlier = current
    ? cycles
        .filter((c) => c.status !== "DRAFT" && c.startDate.getTime() < current.startDate.getTime())
        .sort((a, b) => a.startDate.getTime() - b.startDate.getTime())
    : [];
  const byLot = new Map<string, ArrearsLine[]>();
  if (earlier.length === 0) return byLot;
  const charges = await assessmentsRepo.listAssessmentsForCycles(
    organizationId,
    earlier.map((c) => c.id),
  );
  const order = new Map(earlier.map((c, i) => [c.id, i]));
  const nameOf = new Map(earlier.map((c) => [c.id, c.name]));
  for (const a of charges.sort((x, y) => order.get(x.cycleId)! - order.get(y.cycleId)!)) {
    if (a.status === "CANCELLED") continue;
    const lines = byLot.get(a.lotId) ?? [];
    lines.push({
      assessmentId: a.id,
      cycleId: a.cycleId,
      cycleName: nameOf.get(a.cycleId) ?? "",
      remainingMillimes: Math.max(0, a.amountMillimes - a.paidMillimes),
      partlyPaid: a.paidMillimes > 0 && a.paidMillimes < a.amountMillimes,
    });
    byLot.set(a.lotId, lines);
  }
  return byLot;
}

export interface ExpenseMonth {
  /** "YYYY-MM" — formatted for display by the UI in the viewer's language. */
  month: string;
  totalMillimes: number;
  items: Expense[];
}

/** Expenses grouped by calendar month, oldest first — the layout of the source ledger. */
export function groupExpensesByMonth(expenses: Expense[]): ExpenseMonth[] {
  const byMonth = new Map<string, ExpenseMonth>();
  for (const expense of expenses) {
    const month = expense.date.toISOString().slice(0, 7);
    const group = byMonth.get(month) ?? { month, totalMillimes: 0, items: [] };
    group.totalMillimes += expense.amountMillimes;
    group.items.push(expense);
    byMonth.set(month, group);
  }
  return Array.from(byMonth.values()).sort((a, b) => a.month.localeCompare(b.month));
}

export async function getExpenseMonths(
  session: AuthorizedSession,
  organizationId: string,
  cycleId: string,
): Promise<ExpenseMonth[]> {
  requireOrganization(session, organizationId);
  requirePermission(session, "expenses:read");
  return groupExpensesByMonth(await expensesRepo.listExpensesForCycle(organizationId, cycleId));
}

export interface CycleTotals {
  /** This cycle's charges, and what is paid on them. */
  expectedMillimes: number;
  collectedMillimes: number;
  /** Still owed on earlier cycles' charges, carried over. */
  arrearsMillimes: number;
  /** Still owed in all: this cycle's charges and the arrears. */
  outstandingMillimes: number;
  lotCount: number;
  paid: number;
  partial: number;
  unpaid: number;
}

export function totalsFromLotRows(rows: LotRow[]): CycleTotals {
  const totals: CycleTotals = {
    expectedMillimes: 0,
    collectedMillimes: 0,
    arrearsMillimes: 0,
    outstandingMillimes: 0,
    lotCount: rows.length,
    paid: 0,
    partial: 0,
    unpaid: 0,
  };
  for (const row of rows) {
    totals.expectedMillimes += row.dueMillimes;
    totals.collectedMillimes += row.paidMillimes;
    totals.arrearsMillimes += row.arrearsMillimes;
    if (row.status === "PAID") totals.paid += 1;
    else if (row.status === "PARTIAL") totals.partial += 1;
    else totals.unpaid += 1;
  }
  totals.outstandingMillimes = totals.expectedMillimes - totals.collectedMillimes + totals.arrearsMillimes;
  return totals;
}

export interface BlocProgress {
  blocId: string | null;
  name: string;
  lotCount: number;
  paidCount: number;
  expectedMillimes: number;
  collectedMillimes: number;
}

export function progressByBloc(rows: LotRow[]): BlocProgress[] {
  const byBloc = new Map<string, BlocProgress>();
  for (const row of rows) {
    const key = row.blocId ?? "";
    const entry = byBloc.get(key) ?? {
      blocId: row.blocId,
      name: row.blocName,
      lotCount: 0,
      paidCount: 0,
      expectedMillimes: 0,
      collectedMillimes: 0,
    };
    entry.lotCount += 1;
    if (row.status === "PAID") entry.paidCount += 1;
    entry.expectedMillimes += row.dueMillimes;
    entry.collectedMillimes += row.paidMillimes;
    byBloc.set(key, entry);
  }
  return Array.from(byBloc.values());
}

export interface CycleOverview {
  totals: CycleTotals;
  blocs: BlocProgress[];
  treasury: CycleTreasury;
  expenseMonths: ExpenseMonth[];
}

/** Everything the dashboard shows for one cycle. */
export async function getCycleOverview(
  session: AuthorizedSession,
  organizationId: string,
  cycle: Cycle,
): Promise<CycleOverview> {
  requireOrganization(session, organizationId);
  requirePermission(session, "treasury:read");

  const [rows, treasury, expenseMonths] = await Promise.all([
    getLotRows(session, organizationId, cycle.id),
    computeCycleTreasury(organizationId, cycle),
    getExpenseMonths(session, organizationId, cycle.id),
  ]);
  return { totals: totalsFromLotRows(rows), blocs: progressByBloc(rows), treasury, expenseMonths };
}

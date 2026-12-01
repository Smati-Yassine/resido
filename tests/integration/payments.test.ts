import { describe, expect, it } from "vitest";
import * as payments from "@/lib/domain/payments/service";
import * as expenses from "@/lib/domain/expenses/service";
import * as cycles from "@/lib/domain/cycles/service";
import * as overview from "@/lib/domain/overview/service";
import { otherIncomeMillimes } from "@/lib/domain/payments/schema";
import { setupTestDb, unwrap, key, residenceWithOpenCycle } from "./helpers";

setupTestDb();

describe("payments", () => {
  it("settles several lots at once, one of them partly, and keeps the note", async () => {
    const { session, residence, cycle, assessmentOf } = await residenceWithOpenCycle();
    const payment = unwrap(
      await payments.recordPayment(session, residence.id, {
        payerName: "Payer",
        date: "2026-03-02",
        method: "CHECK",
        note: "Chèque n° 4471",
        idempotencyKey: key(),
        allocations: [
          { assessmentId: assessmentOf("A11"), amountMillimes: "1000" },
          { assessmentId: assessmentOf("A12"), amountMillimes: "500" },
        ],
      }),
    );
    expect(payment).toMatchObject({ amountMillimes: 1_500_000, note: "Chèque n° 4471", method: "CHECK" });

    const rows = await overview.getLotRows(session, residence.id, cycle.id);
    expect(rows.find((r) => r.code === "A11")?.status).toBe("PAID");
    expect(rows.find((r) => r.code === "A12")).toMatchObject({ status: "PARTIAL", paidMillimes: 500_000 });

    // The rest of A12 is completed later.
    unwrap(
      await payments.recordPayment(session, residence.id, {
        date: "2026-04-01",
        method: "CASH",
        idempotencyKey: key(),
        allocations: [{ assessmentId: assessmentOf("A12"), amountMillimes: "1000" }],
      }),
    );
    const after = await overview.getLotRows(session, residence.id, cycle.id);
    expect(after.find((r) => r.code === "A12")?.status).toBe("PAID");
    expect(unwrap(await payments.listPaymentsForCycle(session, residence.id, cycle.id))).toHaveLength(2);
  });

  it("refuses to overpay a lot", async () => {
    const { session, residence, assessmentOf } = await residenceWithOpenCycle();
    const result = await payments.recordPayment(session, residence.id, {
      date: "2026-03-02",
      method: "CASH",
      idempotencyKey: key(),
      allocations: [{ assessmentId: assessmentOf("A11"), amountMillimes: "1000.001" }],
    });
    expect(result).toMatchObject({ ok: false, code: "OVER_ALLOCATION" });
  });

  it("is idempotent on retry", async () => {
    const { session, residence, cycle, assessmentOf } = await residenceWithOpenCycle();
    const input = {
      date: "2026-03-02",
      method: "CASH" as const,
      idempotencyKey: key(),
      allocations: [{ assessmentId: assessmentOf("B11"), amountMillimes: "100" }],
    };
    const first = unwrap(await payments.recordPayment(session, residence.id, input));
    const second = unwrap(await payments.recordPayment(session, residence.id, input));
    expect(second.id).toBe(first.id);
    const treasury = unwrap(await cycles.getCycleTreasury(session, residence.id, cycle.id));
    expect(treasury.incomeMillimes).toBe(100_000);
  });

  it("still records a late payment in a closed cycle", async () => {
    const { session, residence, cycle, assessmentOf } = await residenceWithOpenCycle();
    unwrap(await cycles.closeCycle(session, residence.id, { cycleId: cycle.id }));
    unwrap(
      await payments.recordPayment(session, residence.id, {
        date: "2026-03-02",
        method: "CASH",
        idempotencyKey: key(),
        allocations: [{ assessmentId: assessmentOf("A11"), amountMillimes: "1" }],
      }),
    );
    const row = (await overview.getLotRows(session, residence.id, cycle.id)).find((r) => r.code === "A11")!;
    expect(row).toMatchObject({ paidMillimes: 1_000, status: "PARTIAL" });
  });

  it("cancelling a payment restores what the lot owes", async () => {
    const { session, residence, cycle, assessmentOf } = await residenceWithOpenCycle();
    const payment = unwrap(
      await payments.recordPayment(session, residence.id, {
        date: "2026-03-02",
        method: "CASH",
        idempotencyKey: key(),
        allocations: [{ assessmentId: assessmentOf("A11"), amountMillimes: "400" }],
      }),
    );
    unwrap(await payments.cancelPayment(session, residence.id, { paymentId: payment.id, reason: "typo" }));
    const rows = await overview.getLotRows(session, residence.id, cycle.id);
    expect(rows.find((r) => r.code === "A11")).toMatchObject({ status: "UNPAID", paidMillimes: 0 });
  });
});

describe("editing and deleting payments", () => {
  const pay = async (ctx: Awaited<ReturnType<typeof residenceWithOpenCycle>>, codes: [string, string][]) =>
    unwrap(
      await payments.recordPayment(ctx.session, ctx.residence.id, {
        date: "2026-03-02",
        method: "CASH",
        idempotencyKey: key(),
        allocations: codes.map(([c, amount]) => ({ assessmentId: ctx.assessmentOf(c), amountMillimes: amount })),
      }),
    );
  const lotRow = async (ctx: Awaited<ReturnType<typeof residenceWithOpenCycle>>, code: string) =>
    (await overview.getLotRows(ctx.session, ctx.residence.id, ctx.cycle.id)).find((r) => r.code === code)!;

  it("replaces the units and amounts of a payment, moving what each unit owes", async () => {
    const ctx = await residenceWithOpenCycle();
    const payment = await pay(ctx, [["A11", "1000"]]);
    expect((await lotRow(ctx, "A11")).status).toBe("PAID");

    const edited = unwrap(
      await payments.updatePayment(ctx.session, ctx.residence.id, {
        paymentId: payment.id,
        date: "2026-03-05",
        method: "CHECK",
        note: "corrected",
        allocations: [
          { assessmentId: ctx.assessmentOf("A11"), amountMillimes: "400" },
          { assessmentId: ctx.assessmentOf("B11"), amountMillimes: "2000" },
        ],
      }),
    );
    expect(edited).toMatchObject({ id: payment.id, amountMillimes: 2_400_000, method: "CHECK", note: "corrected" });
    expect(await lotRow(ctx, "A11")).toMatchObject({ status: "PARTIAL", paidMillimes: 400_000 });
    expect((await lotRow(ctx, "B11")).status).toBe("PAID");
    const treasury = unwrap(await cycles.getCycleTreasury(ctx.session, ctx.residence.id, ctx.cycle.id));
    expect(treasury.incomeMillimes).toBe(2_400_000);
  });

  it("lets a payment keep the amount it already covers, but never overpay", async () => {
    const ctx = await residenceWithOpenCycle();
    const payment = await pay(ctx, [["A11", "1000"]]);
    // A11 is fully paid by this very payment: re-saving the same amount is fine…
    unwrap(
      await payments.updatePayment(ctx.session, ctx.residence.id, {
        paymentId: payment.id,
        date: "2026-03-02",
        method: "CASH",
        allocations: [{ assessmentId: ctx.assessmentOf("A11"), amountMillimes: "1000" }],
      }),
    );
    // …but more than the unit's charge is refused, and nothing changes.
    const over = await payments.updatePayment(ctx.session, ctx.residence.id, {
      paymentId: payment.id,
      date: "2026-03-02",
      method: "CASH",
      allocations: [{ assessmentId: ctx.assessmentOf("A11"), amountMillimes: "1000.001" }],
    });
    expect(over).toMatchObject({ ok: false, code: "OVER_ALLOCATION" });
    expect((await lotRow(ctx, "A11")).paidMillimes).toBe(1_000_000);
  });

  it("keeps payments of a closed cycle editable", async () => {
    const ctx = await residenceWithOpenCycle();
    const payment = await pay(ctx, [["A11", "100"]]);
    unwrap(await cycles.closeCycle(ctx.session, ctx.residence.id, { cycleId: ctx.cycle.id }));
    unwrap(
      await payments.updatePayment(ctx.session, ctx.residence.id, {
        paymentId: payment.id,
        date: "2026-03-02",
        method: "CASH",
        allocations: [{ assessmentId: ctx.assessmentOf("A11"), amountMillimes: "50" }],
      }),
    );
    expect((await cycles.computeCycleTreasury(ctx.residence.id, ctx.cycle)).incomeMillimes).toBe(50_000);
    unwrap(await payments.cancelPayment(ctx.session, ctx.residence.id, { paymentId: payment.id, reason: "x" }));
    expect((await cycles.computeCycleTreasury(ctx.residence.id, ctx.cycle)).incomeMillimes).toBe(0);
  });
});

describe("expenses", () => {
  it("records against the open cycle and groups by month", async () => {
    const { session, residence, cycle } = await residenceWithOpenCycle();
    for (const [label, amount, date] of [
      ["Salaire concierge", "700", "2026-01-05"],
      ["STEG ascenseur A", "336", "2026-01-20"],
      ["Rapide Ascenseur", "480", "2026-02-10"],
    ]) {
      unwrap(
        await expenses.recordExpense(session, residence.id, {
          label,
          amountMillimes: amount,
          date,
          idempotencyKey: key(),
        }),
      );
    }
    const months = await overview.getExpenseMonths(session, residence.id, cycle.id);
    expect(months.map((m) => [m.month, m.totalMillimes, m.items.length])).toEqual([
      ["2026-01", 1_036_000, 2],
      ["2026-02", 480_000, 1],
    ]);
  });

  it("needs an open cycle", async () => {
    const { session, residence, cycle } = await residenceWithOpenCycle();
    unwrap(await cycles.closeCycle(session, residence.id, { cycleId: cycle.id }));
    const result = await expenses.recordExpense(session, residence.id, {
      label: "x",
      amountMillimes: "1",
      date: "2026-01-01",
      idempotencyKey: key(),
    });
    expect(result).toMatchObject({ ok: false, code: "CYCLE_NOT_OPEN" });
  });
});

describe("editing and deleting expenses", () => {
  it("edits an expense and deletes another, and the treasury follows", async () => {
    const { session, residence, cycle } = await residenceWithOpenCycle();
    const record = async (label: string, amount: string) =>
      unwrap(
        await expenses.recordExpense(session, residence.id, {
          label,
          amountMillimes: amount,
          date: "2026-02-01",
          idempotencyKey: key(),
        }),
      );
    const a = await record("STEG", "300");
    const b = await record("Typo", "50");

    const edited = unwrap(
      await expenses.updateExpense(session, residence.id, {
        expenseId: a.id,
        label: "STEG ascenseur",
        amountMillimes: "336",
        reference: "Chèque 12",
        date: "2026-03-01",
      }),
    );
    expect(edited).toMatchObject({ label: "STEG ascenseur", amountMillimes: 336_000, reference: "Chèque 12" });
    unwrap(await expenses.cancelExpense(session, residence.id, { expenseId: b.id, reason: "typo" }));

    const months = await overview.getExpenseMonths(session, residence.id, cycle.id);
    expect(months.map((m) => [m.month, m.totalMillimes])).toEqual([["2026-03", 336_000]]);
    expect(unwrap(await cycles.getCycleTreasury(session, residence.id, cycle.id)).expenseMillimes).toBe(336_000);
  });

  it("keeps expenses of a closed cycle editable", async () => {
    const { session, residence, cycle } = await residenceWithOpenCycle();
    const e = unwrap(
      await expenses.recordExpense(session, residence.id, {
        label: "x",
        amountMillimes: "10",
        date: "2026-02-01",
        idempotencyKey: key(),
      }),
    );
    unwrap(await cycles.closeCycle(session, residence.id, { cycleId: cycle.id }));
    unwrap(
      await expenses.updateExpense(session, residence.id, {
        expenseId: e.id,
        label: "y",
        amountMillimes: "5",
        date: "2026-02-01",
      }),
    );
    expect((await cycles.computeCycleTreasury(residence.id, cycle)).expenseMillimes).toBe(5_000);
    unwrap(await expenses.cancelExpense(session, residence.id, { expenseId: e.id, reason: "x" }));
    expect((await cycles.computeCycleTreasury(residence.id, cycle)).expenseMillimes).toBe(0);
  });
});

describe("overview", () => {
  it("summarises lots, blocs and treasury for the dashboard", async () => {
    const { session, residence, cycle, assessmentOf } = await residenceWithOpenCycle();
    unwrap(
      await payments.recordPayment(session, residence.id, {
        date: "2026-03-02",
        method: "BANK_TRANSFER",
        idempotencyKey: key(),
        allocations: [
          { assessmentId: assessmentOf("A11"), amountMillimes: "1000" },
          { assessmentId: assessmentOf("B11"), amountMillimes: "500" },
        ],
      }),
    );
    unwrap(
      await expenses.recordExpense(session, residence.id, {
        label: "x",
        amountMillimes: "200",
        date: "2026-03-03",
        idempotencyKey: key(),
      }),
    );

    const current = unwrap(await cycles.listCycles(session, residence.id)).find((c) => c.id === cycle.id)!;
    const data = await overview.getCycleOverview(session, residence.id, current);
    expect(data.totals).toMatchObject({
      expectedMillimes: 4_500_000,
      collectedMillimes: 1_500_000,
      outstandingMillimes: 3_000_000,
      paid: 1,
      partial: 1,
      unpaid: 1,
    });
    expect(data.blocs.map((b) => [b.name, b.lotCount, b.paidCount, b.collectedMillimes])).toEqual([
      ["Bloc A", 2, 1, 1_000_000],
      ["Bloc B", 1, 0, 500_000],
    ]);
    expect(data.treasury).toMatchObject({
      incomeMillimes: 1_500_000,
      expenseMillimes: 200_000,
      closingBalanceMillimes: 1_300_000,
    });
  });
});

describe("earlier cycles' charges", () => {
  /** 2026 closed with A11 unpaid and A12 half paid; 2027 open. Charges: A11 1000, A12 1500, B11 2000. */
  async function twoCycles() {
    const base = await residenceWithOpenCycle();
    const { session, residence } = base;
    for (const [code, amount] of [
      ["A12", "750"],
      ["B11", "2000"],
    ]) {
      unwrap(
        await payments.recordPayment(session, residence.id, {
          date: "2026-03-01",
          method: "CASH",
          idempotencyKey: key(),
          allocations: [{ assessmentId: base.assessmentOf(code), amountMillimes: amount }],
        }),
      );
    }
    unwrap(await cycles.closeCycle(session, residence.id, { cycleId: base.cycle.id }));
    const draft = unwrap(await cycles.createCycle(session, residence.id, { name: "2027", startDate: "2027-01-01" }));
    const next = unwrap(await cycles.openCycle(session, residence.id, { cycleId: draft.id }));
    const rowsOf = async (cycleId: string) => overview.getLotRows(session, residence.id, cycleId);
    const row = async (cycleId: string, code: string) => (await rowsOf(cycleId)).find((r) => r.code === code)!;
    return { ...base, c2026: base.cycle, c2027: next, rowsOf, row };
  }

  it("keeps each cycle to its own charges — nothing unpaid carries over", async () => {
    const { session, residence, c2027, rowsOf, row } = await twoCycles();
    expect(await row(c2027.id, "A11")).toMatchObject({ dueMillimes: 1_000_000, paidMillimes: 0, status: "UNPAID" });
    expect(overview.totalsFromLotRows(await rowsOf(c2027.id))).toMatchObject({
      expectedMillimes: 4_500_000,
      collectedMillimes: 0,
      outstandingMillimes: 4_500_000,
    });

    // 2027 closes with A11 still unpaid: from 2028 both years can still be paid, each in its own cycle.
    unwrap(await cycles.closeCycle(session, residence.id, { cycleId: c2027.id }));
    const draft = unwrap(await cycles.createCycle(session, residence.id, { name: "2028", startDate: "2028-01-01" }));
    const c2028 = unwrap(await cycles.openCycle(session, residence.id, { cycleId: draft.id }));
    const a11 = await row(c2028.id, "A11");
    expect(a11).toMatchObject({ dueMillimes: 1_000_000, status: "UNPAID" });
    expect(a11.earlierCharges.map((a) => [a.cycleName, a.remainingMillimes])).toEqual([
      ["2026", 1_000_000],
      ["2027", 1_000_000],
    ]);
    expect(overview.totalsFromLotRows(await rowsOf(c2028.id)).outstandingMillimes).toBe(4_500_000);
  });

  it("counts an earlier charge paid now in the cycle collecting it — the closed cycle's balance stays", async () => {
    const { session, residence, c2026, c2027, row } = await twoCycles();
    const closing2026 = (await cycles.computeCycleTreasury(residence.id, c2026)).closingBalanceMillimes;
    const a11 = await row(c2027.id, "A11");

    // One year paid in 2027: the oldest charge, 2026's.
    const paid = unwrap(
      await payments.recordPayment(session, residence.id, {
        date: "2027-02-01",
        method: "CASH",
        idempotencyKey: key(),
        cycleId: c2027.id,
        allocations: [{ assessmentId: a11.earlierCharges[0].assessmentId, amountMillimes: "1000" }],
      }),
    );
    expect(paid.cycleId).toBe(c2027.id);
    expect(await row(c2026.id, "A11")).toMatchObject({ status: "PAID" });
    expect(await row(c2027.id, "A11")).toMatchObject({ paidMillimes: 0, status: "UNPAID" });
    expect((await cycles.computeCycleTreasury(residence.id, c2026)).closingBalanceMillimes).toBe(closing2026);
    expect((await cycles.computeCycleTreasury(residence.id, c2027)).incomeMillimes).toBe(1_000_000);
    expect(unwrap(await payments.listPaymentsForCycle(session, residence.id, c2027.id)).map((p) => p.id)).toEqual([
      paid.id,
    ]);
    expect(unwrap(await payments.listPaymentsForCycle(session, residence.id, c2026.id))).toHaveLength(2);

    // Deleting 2027 takes the payment with it: 2026's charge is owed again.
    unwrap(await cycles.deleteCycle(session, residence.id, { cycleId: c2027.id }));
    expect(await row(c2026.id, "A11")).toMatchObject({ paidMillimes: 0, status: "UNPAID" });
  });
});

describe("other income", () => {
  it("counts money beyond the charges in the cycle collecting it, and settles nothing more", async () => {
    const { session, residence, cycle, assessmentOf } = await residenceWithOpenCycle();
    // An overpayment: A11 (1000) paid with 1000.520.
    const over = unwrap(
      await payments.recordPayment(session, residence.id, {
        date: "2026-03-01",
        method: "CASH",
        idempotencyKey: key(),
        cycleId: cycle.id,
        allocations: [{ assessmentId: assessmentOf("A11"), amountMillimes: "1000" }],
        otherMillimes: "0.520",
      }),
    );
    expect(over.amountMillimes).toBe(1_000_520);
    expect(otherIncomeMillimes(over)).toBe(520);
    // Money no charge bills: a bank adjustment.
    const adjustment = unwrap(
      await payments.recordPayment(session, residence.id, {
        date: "2026-03-02",
        method: "BANK_TRANSFER",
        idempotencyKey: key(),
        cycleId: cycle.id,
        payerName: "Banque",
        allocations: [],
        otherMillimes: "71.330",
      }),
    );
    expect(adjustment).toMatchObject({ amountMillimes: 71_330, payerName: "Banque", allocations: [] });
    expect((await cycles.computeCycleTreasury(residence.id, cycle)).incomeMillimes).toBe(1_071_850);
    const rows = await overview.getLotRows(session, residence.id, cycle.id);
    expect(overview.totalsFromLotRows(rows).collectedMillimes).toBe(1_000_000);

    // Nothing at all is refused; so is other income without the cycle collecting it.
    for (const input of [
      { allocations: [], otherMillimes: "0" },
      { allocations: [], otherMillimes: "5", cycleId: undefined },
    ]) {
      const result = await payments.recordPayment(session, residence.id, {
        date: "2026-03-03",
        method: "CASH",
        idempotencyKey: key(),
        cycleId: cycle.id,
        ...input,
      });
      expect(result.ok).toBe(false);
    }

    // Editing it away leaves the charge's part only.
    const edited = unwrap(
      await payments.updatePayment(session, residence.id, {
        paymentId: over.id,
        date: "2026-03-01",
        method: "CASH",
        allocations: [{ assessmentId: assessmentOf("A11"), amountMillimes: "1000" }],
      }),
    );
    expect(edited.amountMillimes).toBe(1_000_000);
  });
});

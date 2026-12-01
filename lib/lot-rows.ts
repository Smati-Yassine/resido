import type { LotRow } from "@/lib/domain/overview/service";
import type { OutstandingLot } from "@/components/workspace/PaymentModal";

/**
 * Every charge the payment form can settle from the cycle on screen: each
 * lot's charges in earlier cycles (oldest first), then its charge in this
 * cycle. Settled ones are included (owing 0): the form hides them
 * when recording, but an edited payment may cover them.
 */
export function paymentLots(rows: LotRow[]): OutstandingLot[] {
  return rows.flatMap((r) => {
    const base = { lotId: r.lotId, code: r.code, bloc: r.blocName, owners: r.owners, ownerName: r.ownerName };
    return [
      ...r.earlierCharges.map((a) => ({
        ...base,
        assessmentId: a.assessmentId,
        cycleName: a.cycleName,
        remainingMillimes: a.remainingMillimes,
        partlyPaid: a.partlyPaid,
      })),
      {
        ...base,
        assessmentId: r.assessmentId,
        cycleName: null,
        remainingMillimes: r.dueMillimes - r.paidMillimes,
        partlyPaid: r.paidMillimes > 0 && r.paidMillimes < r.dueMillimes,
      },
    ];
  });
}

/** Each charge of the cycle on screen by its unit's code, earlier ones by code and cycle: "C31 (2025)". */
export function chargeLabels(rows: LotRow[]): Map<string, string> {
  const labels = new Map<string, string>();
  for (const r of rows) {
    labels.set(r.assessmentId, r.code);
    for (const a of r.earlierCharges) labels.set(a.assessmentId, `${r.code} (${a.cycleName})`);
  }
  return labels;
}

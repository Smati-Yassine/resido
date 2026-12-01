import type { Dictionary } from "@/lib/i18n/dictionaries";
import type { PrintPayment } from "./load";

/** What a printed payment paid: its charges' codes, and "other income" when it brought some. */
export function paymentWhat(p: PrintPayment, t: Pick<Dictionary, "otherIncomeTag">): string {
  return [p.lots, p.otherMillimes > 0 ? t.otherIncomeTag : ""].filter(Boolean).join(", ");
}

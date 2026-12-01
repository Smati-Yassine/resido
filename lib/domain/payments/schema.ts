import { z } from "zod";
import {
  objectIdSchema,
  dateSchema,
  idempotencyKeySchema,
  millimesInputSchema,
  nonNegativeMillimesInputSchema,
} from "@/lib/validation/primitives";
import { PAYMENT_METHODS, type PaymentMethod } from "./methods";

export { PAYMENT_METHODS, type PaymentMethod };

export const PAYMENT_STATUSES = ["COMPLETED", "CANCELLED", "REVERSED"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

const positiveMillimesInputSchema = millimesInputSchema.refine((v) => v > 0, {
  message: "AMOUNT_NOT_POSITIVE",
});

/**
 * One payment can settle several lots, each fully or partly: an allocation
 * smaller than the lot's remaining due leaves it PARTIALLY_PAID, to be
 * completed by a later payment.
 */
export const paymentAllocationInputSchema = z.object({
  assessmentId: objectIdSchema,
  amountMillimes: positiveMillimesInputSchema,
});

const paymentFields = {
  /** The owner paying, when the payer is a known owner; `payerName` then snapshots their name. */
  ownerId: objectIdSchema.optional(),
  payerName: z.string().trim().max(120).optional(),
  date: dateSchema,
  method: z.enum(PAYMENT_METHODS),
  note: z.string().trim().max(500).optional(),
  allocations: z.array(paymentAllocationInputSchema),
  /**
   * Money received on top of the charges it pays — an overpayment, or income
   * no charge bills (a bank adjustment, a payment for nothing on file): it
   * counts in the treasury of the cycle collecting it, and settles nothing.
   */
  otherMillimes: nonNegativeMillimesInputSchema.optional(),
};

/** A payment brings in something: it pays a charge, or other income. */
const bringsSomething = <T extends { allocations: unknown[]; otherMillimes?: number }>(v: T) =>
  v.allocations.length > 0 || (v.otherMillimes ?? 0) > 0;
const NOTHING_MESSAGE = { message: "NO_ALLOCATION", path: ["allocations"] };

const distinctAllocations = <T extends { allocations: { assessmentId: string }[] }>(v: T) =>
  new Set(v.allocations.map((a) => a.assessmentId)).size === v.allocations.length;
const DISTINCT_MESSAGE = { message: "Each assessment can appear at most once per payment", path: ["allocations"] };

export const createPaymentInputSchema = z
  .object({
    ...paymentFields,
    idempotencyKey: idempotencyKeySchema,
    /** The cycle the money is collected in (the one on screen); by default the latest cycle it pays. */
    cycleId: objectIdSchema.optional(),
  })
  .refine(distinctAllocations, DISTINCT_MESSAGE)
  .refine(bringsSomething, NOTHING_MESSAGE);
// z.input — money fields arrive as raw decimal strings from forms.
export type CreatePaymentInput = z.input<typeof createPaymentInputSchema>;

/** Editing replaces the payment's date, method, note and allocations as a whole. */
export const updatePaymentInputSchema = z
  .object({ ...paymentFields, paymentId: objectIdSchema })
  .refine(distinctAllocations, DISTINCT_MESSAGE)
  .refine(bringsSomething, NOTHING_MESSAGE);
export type UpdatePaymentInput = z.input<typeof updatePaymentInputSchema>;

export const voidPaymentInputSchema = z.object({
  paymentId: objectIdSchema,
  reason: z.string().trim().min(1),
});
export type VoidPaymentInput = z.infer<typeof voidPaymentInputSchema>;

export interface PaymentAllocation {
  assessmentId: string;
  lotId: string;
  cycleId: string;
  amountMillimes: number;
}

export interface Payment {
  id: string;
  organizationId: string;
  ownerId: string | null;
  payerName: string | null;
  date: Date;
  amountMillimes: number;
  method: PaymentMethod;
  note: string | null;
  status: PaymentStatus;
  cancelledReason: string | null;
  idempotencyKey: string;
  /** The charges it pays. `amountMillimes` may be more: the rest is other income (see `otherIncomeMillimes`). */
  allocations: PaymentAllocation[];
  /**
   * The cycle the money was collected in — its treasury counts the whole
   * payment, earlier cycles' charges it pays and other income included. Null
   * on older payments: each allocation counts in its own charge's cycle.
   */
  cycleId: string | null;
  createdBy: string;
}

/** What a payment brings in beyond the charges it pays. */
export function otherIncomeMillimes(payment: Pick<Payment, "amountMillimes" | "allocations">): number {
  return payment.amountMillimes - payment.allocations.reduce((sum, a) => sum + a.amountMillimes, 0);
}

/** What a payment brings into `cycleId`'s treasury. */
export function incomeInCycle(payment: Payment, cycleId: string): number {
  if (payment.cycleId) return payment.cycleId === cycleId ? payment.amountMillimes : 0;
  return payment.allocations.reduce((sum, a) => (a.cycleId === cycleId ? sum + a.amountMillimes : sum), 0);
}

/** The allocations `cycleId` shows for a payment: all of them in the cycle it was collected in. */
export function allocationsInCycle(payment: Payment, cycleId: string): PaymentAllocation[] {
  if (payment.cycleId) return payment.cycleId === cycleId ? payment.allocations : [];
  return payment.allocations.filter((a) => a.cycleId === cycleId);
}

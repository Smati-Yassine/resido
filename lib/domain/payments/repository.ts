import { ObjectId, type ClientSession } from "mongodb";
import { getDb } from "@/lib/db/client";
import { COLLECTIONS } from "@/lib/db/collections";
import { fromObjectId, toObjectId } from "@/lib/db/ids";
import type { Payment, PaymentAllocation, PaymentMethod, PaymentStatus } from "./schema";

interface PaymentDoc {
  _id: ObjectId;
  organizationId: ObjectId;
  ownerId?: ObjectId | null;
  payerName: string | null;
  date: Date;
  amountMillimes: number;
  method: PaymentMethod;
  note: string | null;
  status: PaymentStatus;
  cancelledReason: string | null;
  idempotencyKey: string;
  allocations: { assessmentId: ObjectId; lotId: ObjectId; cycleId: ObjectId; amountMillimes: number }[];
  /** The cycle the money was collected in; absent on older payments (see Payment.cycleId). */
  cycleId?: ObjectId | null;
  createdBy: ObjectId;
}

function toDomain(doc: PaymentDoc): Payment {
  return {
    id: fromObjectId(doc._id),
    organizationId: fromObjectId(doc.organizationId),
    ownerId: doc.ownerId ? fromObjectId(doc.ownerId) : null,
    payerName: doc.payerName ?? null,
    date: doc.date,
    amountMillimes: doc.amountMillimes,
    method: doc.method,
    note: doc.note ?? null,
    status: doc.status,
    cancelledReason: doc.cancelledReason,
    idempotencyKey: doc.idempotencyKey,
    allocations: doc.allocations.map((a): PaymentAllocation => ({
      assessmentId: fromObjectId(a.assessmentId),
      lotId: fromObjectId(a.lotId),
      cycleId: fromObjectId(a.cycleId),
      amountMillimes: a.amountMillimes,
    })),
    cycleId: doc.cycleId ? fromObjectId(doc.cycleId) : null,
    createdBy: fromObjectId(doc.createdBy),
  };
}

async function collection() {
  const db = await getDb();
  return db.collection<PaymentDoc>(COLLECTIONS.payments);
}

export class DuplicateIdempotencyKeyError extends Error {}

export interface InsertPaymentInput {
  ownerId: string | null;
  payerName: string | null;
  date: Date;
  amountMillimes: number;
  method: PaymentMethod;
  note: string | null;
  idempotencyKey: string;
  allocations: PaymentAllocation[];
  cycleId: string;
  createdBy: string;
}

export async function insertPayment(
  organizationId: string,
  input: InsertPaymentInput,
  session: ClientSession,
): Promise<Payment> {
  const doc: PaymentDoc = {
    _id: new ObjectId(),
    organizationId: toObjectId(organizationId),
    ownerId: input.ownerId ? toObjectId(input.ownerId) : null,
    payerName: input.payerName,
    date: input.date,
    amountMillimes: input.amountMillimes,
    method: input.method,
    note: input.note,
    status: "COMPLETED",
    cancelledReason: null,
    idempotencyKey: input.idempotencyKey,
    allocations: input.allocations.map((a) => ({
      assessmentId: toObjectId(a.assessmentId),
      lotId: toObjectId(a.lotId),
      cycleId: toObjectId(a.cycleId),
      amountMillimes: a.amountMillimes,
    })),
    cycleId: toObjectId(input.cycleId),
    createdBy: toObjectId(input.createdBy),
  };
  try {
    await (await collection()).insertOne(doc, { session });
  } catch (error) {
    if (typeof error === "object" && error !== null && (error as { code?: unknown }).code === 11000) {
      throw new DuplicateIdempotencyKeyError("A payment with this idempotency key already exists");
    }
    throw error;
  }
  return toDomain(doc);
}

export async function findPaymentByIdempotencyKey(
  organizationId: string,
  idempotencyKey: string,
): Promise<Payment | null> {
  const doc = await (await collection()).findOne({ organizationId: toObjectId(organizationId), idempotencyKey });
  return doc ? toDomain(doc) : null;
}

export async function findPaymentById(organizationId: string, id: string): Promise<Payment | null> {
  const doc = await (await collection()).findOne({ _id: toObjectId(id), organizationId: toObjectId(organizationId) });
  return doc ? toDomain(doc) : null;
}

/** COMPLETED payments collected in the cycle (older ones: with an allocation in it), newest first. */
export async function listPaymentsForCycle(organizationId: string, cycleId: string): Promise<Payment[]> {
  const docs = await (
    await collection()
  )
    .find({
      organizationId: toObjectId(organizationId),
      status: "COMPLETED",
      $or: [{ cycleId: toObjectId(cycleId) }, { cycleId: { $in: [null] }, "allocations.cycleId": toObjectId(cycleId) }],
    })
    .sort({ date: -1, _id: -1 })
    .toArray();
  return docs.map(toDomain);
}

/** Every payment a cycle's deletion takes with it: collected in it, or paying one of its charges. */
export async function listPaymentsTouchingCycle(organizationId: string, cycleId: string): Promise<Payment[]> {
  const id = toObjectId(cycleId);
  const docs = await (
    await collection()
  )
    .find({ organizationId: toObjectId(organizationId), $or: [{ cycleId: id }, { "allocations.cycleId": id }] })
    .toArray();
  return docs.map(toDomain);
}

export async function markPaymentVoided(
  organizationId: string,
  paymentId: string,
  status: "CANCELLED" | "REVERSED",
  reason: string,
  session: ClientSession,
): Promise<Payment | null> {
  const result = await (
    await collection()
  ).findOneAndUpdate(
    { _id: toObjectId(paymentId), organizationId: toObjectId(organizationId), status: "COMPLETED" },
    { $set: { status, cancelledReason: reason } },
    { returnDocument: "after", session },
  );
  return result ? toDomain(result) : null;
}

/** The COMPLETED payments' allocations summed per cycle, for every cycle of the residence at once. */
export async function sumCompletedPaymentsByCycle(organizationId: string): Promise<Map<string, number>> {
  const result = await (
    await collection()
  )
    .aggregate<{ _id: ObjectId; total: number }>([
      { $match: { organizationId: toObjectId(organizationId), status: "COMPLETED" } },
      // The whole payment in the cycle it was collected in; older payments, each allocation in its own.
      {
        $project: {
          parts: {
            $cond: [
              { $ifNull: ["$cycleId", false] },
              [{ cycleId: "$cycleId", amountMillimes: "$amountMillimes" }],
              "$allocations",
            ],
          },
        },
      },
      { $unwind: "$parts" },
      { $group: { _id: "$parts.cycleId", total: { $sum: "$parts.amountMillimes" } } },
    ])
    .toArray();
  return new Map(result.map((r) => [fromObjectId(r._id), r.total]));
}

/** Rewrites a COMPLETED payment's content (edit) — it stays in the cycle it was collected in. Null if it is no longer COMPLETED. */
export async function replacePaymentContent(
  organizationId: string,
  paymentId: string,
  input: Omit<InsertPaymentInput, "idempotencyKey" | "createdBy" | "cycleId">,
  session: ClientSession,
): Promise<Payment | null> {
  const result = await (
    await collection()
  ).findOneAndUpdate(
    { _id: toObjectId(paymentId), organizationId: toObjectId(organizationId), status: "COMPLETED" },
    {
      $set: {
        ownerId: input.ownerId ? toObjectId(input.ownerId) : null,
        payerName: input.payerName,
        date: input.date,
        amountMillimes: input.amountMillimes,
        method: input.method,
        note: input.note,
        allocations: input.allocations.map((a) => ({
          assessmentId: toObjectId(a.assessmentId),
          lotId: toObjectId(a.lotId),
          cycleId: toObjectId(a.cycleId),
          amountMillimes: a.amountMillimes,
        })),
      },
    },
    { returnDocument: "after", session },
  );
  return result ? toDomain(result) : null;
}

/** Whether any recorded (not cancelled) payment covers this lot, in any cycle. */
export async function lotHasPayments(organizationId: string, lotId: string): Promise<boolean> {
  const doc = await (
    await collection()
  ).findOne(
    { organizationId: toObjectId(organizationId), status: "COMPLETED", "allocations.lotId": toObjectId(lotId) },
    { projection: { _id: 1 } },
  );
  return doc !== null;
}

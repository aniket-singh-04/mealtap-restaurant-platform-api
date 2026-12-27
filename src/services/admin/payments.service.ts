import mongoose from "mongoose";
import type { Request } from "express";
import { Types } from "mongoose";
import { OrderModel } from "../../model/order.model";
import { PaymentAttemptModel } from "../../model/paymentAttempt.model";
import { RefundModel } from "../../model/refund.model";
import {
  AdminActionStatus,
  AdminActionType,
  type PaginatedAdminResponse,
} from "../../types/admin.types";
import { RefundStatus } from "../../types/orderTypes";
import { PaymentStatus as PaymentAttemptStatus } from "../../types/paymentTypes";
import { AppError } from "../../utils/AppError";
import {
  createOrGetRefundRecordService,
  processRefundByIdService,
} from "../payment-core.service";
import { recordAdminActionService } from "./audit.service";
import { buildPaginatedResponse, buildRegex, parsePagination } from "./common";

const serializePaymentAttempt = (
  attempt: any,
  refunds: any[],
  order?: { restaurantId?: Types.ObjectId | string; branchId?: Types.ObjectId | string },
) => ({
  id: attempt._id.toString(),
  orderId: attempt.orderId.toString(),
  branchId: attempt.branchId.toString(),
  customerId: attempt.customerId.toString(),
  restaurantId:
    order?.restaurantId && typeof order.restaurantId !== "string"
      ? order.restaurantId.toString()
      : order?.restaurantId ?? null,
  provider: attempt.provider,
  purpose: attempt.purpose,
  status: attempt.status,
  amount: attempt.amount,
  currency: attempt.currency,
  providerRefId: attempt.providerRefId ?? "",
  providerOrderId: attempt.providerOrderId ?? "",
  providerPaymentId: attempt.providerPaymentId ?? "",
  refunds: refunds.map((refund) => ({
    id: refund._id.toString(),
    paymentAttemptId: refund.paymentAttemptId.toString(),
    orderId: refund.orderId.toString(),
    status: refund.status,
    amount: refund.amount,
    reason: refund.reason ?? "",
    providerRefundId: refund.providerRefundId ?? "",
    createdAt: refund.createdAt,
    processedAt: refund.processedAt ?? null,
  })),
  createdAt: attempt.createdAt,
  capturedAt: attempt.capturedAt ?? null,
});

export const listAdminPaymentsService = async (query: {
  page?: string;
  limit?: string;
  search?: string;
  status?: string;
  refundStatus?: string;
  provider?: string;
}): Promise<PaginatedAdminResponse<ReturnType<typeof serializePaymentAttempt>>> => {
  const { page, limit, skip } = parsePagination(query);
  const filter: Record<string, unknown> = {};

  if (query.status?.trim()) {
    filter.status = query.status.trim();
  }

  if (query.provider?.trim()) {
    filter.provider = query.provider.trim();
  }

  const search = query.search?.trim();
  if (search) {
    const searchRegex = buildRegex(search);
    const orFilter: Record<string, unknown>[] = [];

    if (searchRegex) {
      orFilter.push({ providerRefId: searchRegex });
      orFilter.push({ providerOrderId: searchRegex });
      orFilter.push({ providerPaymentId: searchRegex });
    }

    if (Types.ObjectId.isValid(search)) {
      const objectId = new Types.ObjectId(search);
      orFilter.push({ _id: objectId });
      orFilter.push({ orderId: objectId });
      orFilter.push({ customerId: objectId });
    }

    if (orFilter.length) {
      filter.$or = orFilter;
    }
  }

  const rawRefundStatus = query.refundStatus?.trim();
  if (rawRefundStatus) {
    const refundStatus = Object.values(RefundStatus).find((value) => value === rawRefundStatus);
    if (!refundStatus) {
      throw new AppError("Invalid refundStatus", 400);
    }

    const attemptIds = await RefundModel.distinct("paymentAttemptId", {
      status: refundStatus,
    });
    filter._id = { $in: attemptIds };
  }

  const [attempts, total] = await Promise.all([
    PaymentAttemptModel.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    PaymentAttemptModel.countDocuments(filter),
  ]);

  const attemptIds = attempts.map((attempt) => attempt._id);
  const orderIds = attempts.map((attempt) => attempt.orderId);
  const [refunds, orders] = await Promise.all([
    RefundModel.find({ paymentAttemptId: { $in: attemptIds } }).sort({ createdAt: -1 }).lean(),
    OrderModel.find({ _id: { $in: orderIds } })
      .select("restaurantId branchId")
      .lean(),
  ]);

  const refundsByAttemptId = new Map<string, any[]>();
  for (const refund of refunds) {
    const key = refund.paymentAttemptId.toString();
    const current = refundsByAttemptId.get(key) ?? [];
    current.push(refund);
    refundsByAttemptId.set(key, current);
  }

  const ordersById = new Map<string, any>();
  for (const order of orders) {
    ordersById.set(order._id.toString(), order);
  }

  return buildPaginatedResponse(
    attempts.map((attempt) =>
      serializePaymentAttempt(
        attempt,
        refundsByAttemptId.get(attempt._id.toString()) ?? [],
        ordersById.get(attempt.orderId.toString()),
      ),
    ),
    page,
    limit,
    total,
  );
};

export const getAdminPaymentByIdService = async (paymentAttemptId: string) => {
  if (!Types.ObjectId.isValid(paymentAttemptId)) {
    throw new AppError("Invalid paymentAttemptId", 400);
  }

  const attempt = await PaymentAttemptModel.findById(paymentAttemptId).lean();
  if (!attempt) {
    throw new AppError("Payment attempt not found", 404);
  }

  const [refunds, order] = await Promise.all([
    RefundModel.find({ paymentAttemptId: attempt._id }).sort({ createdAt: -1 }).lean(),
    OrderModel.findById(attempt.orderId).select("restaurantId branchId").lean(),
  ]);

  return serializePaymentAttempt(attempt, refunds, order ?? undefined);
};

export const refundAdminPaymentService = async (
  req: Request,
  paymentAttemptId: string,
  input: {
    reason: string;
    idempotencyKey: string;
  },
) => {
  if (!Types.ObjectId.isValid(paymentAttemptId)) {
    throw new AppError("Invalid paymentAttemptId", 400);
  }

  const session = await mongoose.startSession();
  let refundId = "";

  try {
    await session.withTransaction(async () => {
      const attempt = await PaymentAttemptModel.findById(paymentAttemptId).session(session);
      if (!attempt) {
        throw new AppError("Payment attempt not found", 404);
      }

      if (attempt.status !== PaymentAttemptStatus.CAPTURED) {
        throw new AppError("Only captured payment attempts can be refunded manually", 400);
      }

      const refund = await createOrGetRefundRecordService({
        paymentAttemptId,
        actorType: "admin",
        idempotencyKey: input.idempotencyKey,
        reason: input.reason.trim(),
        session,
      });
      if (!refund) {
        throw new AppError("Refund record could not be created", 500);
      }

      refundId = refund._id.toString();

      await recordAdminActionService(
        req,
        {
          adminId: req.admin?._id?.toString(),
          actionType: AdminActionType.PAYMENT_MANUAL_REFUND,
          targetType: "PAYMENT",
          targetId: attempt._id.toString(),
          status: AdminActionStatus.SUCCESS,
          metadata: {
            refundId,
            reason: input.reason.trim(),
            idempotencyKey: input.idempotencyKey,
          },
        },
        session,
      );
    });
  } finally {
    await session.endSession();
  }

  const refund = await processRefundByIdService(refundId);
  if (!refund) {
    throw new AppError("Refund could not be processed", 500);
  }

  return {
    id: refund._id.toString(),
    paymentAttemptId: refund.paymentAttemptId.toString(),
    orderId: refund.orderId.toString(),
    status: refund.status,
    amount: refund.amount,
    reason: refund.reason ?? "",
    providerRefundId: refund.providerRefundId ?? "",
    createdAt: refund.createdAt,
    processedAt: refund.processedAt ?? null,
  };
};

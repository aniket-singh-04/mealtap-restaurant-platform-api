import Razorpay from "razorpay";
import mongoose, { Types } from "mongoose";
import { randomUUID } from "crypto";
import { ENV } from "../config/env";
import {
  appendRefundLog,
  createRefundRecord,
  findOrderById,
  findPaymentAttemptById,
  findRefundById,
  findRefundByPaymentAttemptOrIdempotency,
  findRefundLogsByOrder,
  listCapturedAttemptsForOrder,
  updateRefundRecordById,
} from "../repositories/refund.repository";
import { enqueueBackgroundJob } from "../repositories/background-job.repository";
import { PaymentProvider, PaymentStatus } from "../types/paymentTypes";
import { OrderStatus, RefundStatus } from "../types/orderTypes";
import { BackgroundJobType, RefundActionType } from "../types/platformTypes";
import { AppError } from "../utils/AppError";
import { syncOrderRefundState } from "./payment-state.service";

const razorpay =
  ENV.RAZORPAY_KEY_ID && ENV.RAZORPAY_SECRET
    ? new Razorpay({
        key_id: ENV.RAZORPAY_KEY_ID,
        key_secret: ENV.RAZORPAY_SECRET,
      })
    : null;

const PREPARING_REFUND_PERCENT_BPS = 2500;
const FULL_REFUND_PERCENT_BPS = 10000;

const mapProviderError = (error: unknown, fallbackMessage: string) => {
  const providerError = error as {
    statusCode?: number;
    error?: { description?: string };
    description?: string;
    message?: string;
  };

  const message =
    providerError?.error?.description ??
    providerError?.description ??
    providerError?.message ??
    fallbackMessage;

  const statusCode =
    providerError?.statusCode && providerError.statusCode >= 400 && providerError.statusCode < 500
      ? providerError.statusCode
      : 502;

  return new AppError(message, statusCode);
};

const calculateRefundPolicy = (
  order: {
    OrderStatus: OrderStatus;
    totalsSnapshot: { grandTotal: number };
  },
  capturedAmount: number,
) => {
  const refundPercentBps =
    [
      OrderStatus.PREPARING,
      OrderStatus.READY,
      OrderStatus.COMPLETED,
    ].includes(order.OrderStatus)
      ? PREPARING_REFUND_PERCENT_BPS
      : FULL_REFUND_PERCENT_BPS;

  const baseOrderAmount = order.totalsSnapshot.grandTotal;
  const requestedAmount = Math.min(
    Math.round((baseOrderAmount * refundPercentBps) / 10000),
    capturedAmount,
  );

  return {
    refundPercentBps,
    baseOrderAmount,
    capturedRefundableAmount: capturedAmount,
    requestedAmount,
    eligible: requestedAmount > 0,
  };
};

export const getRefundPolicyForOrderService = async (orderId: string) => {
  const order = await findOrderById(orderId);
  if (!order) {
    throw new AppError("Order not found", 404);
  }

  const capturedAttempts = await listCapturedAttemptsForOrder(orderId);
  const capturedAmount = capturedAttempts.reduce((sum, attempt) => sum + attempt.amount, 0);

  return calculateRefundPolicy(order as any, capturedAmount);
};

export const createOrGetRefundRecordService = async (input: {
  paymentAttemptId: string;
  actorType: "admin" | "customer" | "staff" | "system";
  actorId?: Types.ObjectId;
  idempotencyKey: string;
  reason?: string;
  session?: mongoose.ClientSession;
}) => {
  const existingRefund = await findRefundByPaymentAttemptOrIdempotency(
    input.paymentAttemptId,
    input.idempotencyKey,
    input.session,
  );

  if (existingRefund) {
    return existingRefund;
  }

  const attempt = await findPaymentAttemptById(input.paymentAttemptId, input.session);
  if (!attempt) {
    throw new AppError("Payment attempt not found", 404);
  }

  if (attempt.status !== PaymentStatus.CAPTURED) {
    throw new AppError("Only captured payments can be refunded", 400);
  }

  const order = await findOrderById(attempt.orderId, input.session);
  if (!order) {
    throw new AppError("Order not found", 404);
  }

  const refundPolicy = calculateRefundPolicy(order as any, attempt.amount);
  const manualActionRequired = attempt.provider === PaymentProvider.CASH;

  const refund = await createRefundRecord(
    {
      paymentAttemptId: attempt._id,
      orderId: attempt.orderId,
      restaurantId: order.restaurantId,
      branchId: order.branchId,
      provider: attempt.provider,
      amount: refundPolicy.requestedAmount,
      currency: attempt.currency,
      status: RefundStatus.PENDING,
      idempotencyKey: input.idempotencyKey,
      initiatedByActorType: input.actorType,
      initiatedByActorId: input.actorId,
      reason: input.reason,
      orderStatusAtRequest: order.OrderStatus,
      refundPercentBps: refundPolicy.refundPercentBps,
      baseOrderAmount: refundPolicy.baseOrderAmount,
      capturedRefundableAmount: refundPolicy.capturedRefundableAmount,
      requestedAmount: refundPolicy.requestedAmount,
      manualActionRequired,
      nextRetryAt: new Date(),
    },
    input.session,
  );

  if (!refund) {
    throw new AppError("Refund record could not be created", 500);
  }

  await appendRefundLog({
    refundId: refund._id,
    orderId: refund.orderId,
    restaurantId: refund.restaurantId,
    branchId: refund.branchId,
    actionType: RefundActionType.CREATED,
    status: refund.status,
    message: manualActionRequired
      ? "Cash refund requires manual follow-up."
      : "Refund record created.",
    metadata: {
      requestedAmount: refund.requestedAmount,
      refundPercentBps: refund.refundPercentBps,
    },
  });

  await enqueueBackgroundJob({
    type: BackgroundJobType.REFUND_PROCESS,
    dedupeKey: `refund:${refund._id.toString()}`,
    runAt: new Date(),
    payload: {
      refundId: refund._id.toString(),
    },
  });

  return refund;
};

export const processRefundByIdService = async (refundId: string) => {
  const refund = await findRefundById(refundId);
  if (!refund) {
    throw new AppError("Refund not found", 404);
  }

  if ([RefundStatus.REFUNDED, RefundStatus.PROCESSING].includes(refund.status)) {
    return refund;
  }

  const attempt = await findPaymentAttemptById(refund.paymentAttemptId.toString());
  if (!attempt) {
    throw new AppError("Payment attempt not found", 404);
  }

  await appendRefundLog({
    refundId: refund._id,
    orderId: refund.orderId,
    restaurantId: refund.restaurantId,
    branchId: refund.branchId,
    actionType: RefundActionType.PROCESSING,
    status: RefundStatus.PROCESSING,
    message: "Refund processing started.",
  });

  if (refund.manualActionRequired || attempt.provider === PaymentProvider.CASH) {
    const manualRefund = await updateRefundRecordById(refundId, {
      status: RefundStatus.PENDING,
      nextRetryAt: null,
      lastErrorMessage: "Manual cash refund follow-up required",
      processedAt: new Date(),
    });

    if (manualRefund) {
      await appendRefundLog({
        refundId: manualRefund._id,
        orderId: manualRefund.orderId,
        restaurantId: manualRefund.restaurantId,
        branchId: manualRefund.branchId,
        actionType: RefundActionType.MANUAL_REVIEW_REQUIRED,
        status: manualRefund.status,
        message: "Cash payment refund was logged for offline/manual processing.",
      });
      await syncOrderRefundState(manualRefund.orderId);
    }

    return manualRefund;
  }

  try {
    let providerRefundId = refund.providerRefundId;
    let providerPayload = refund.providerPayload;

    if (razorpay && attempt.providerPaymentId) {
      const providerRefund = await razorpay.payments.refund(attempt.providerPaymentId, {
        amount: refund.amount,
        reverse_all: true,
        notes: {
          orderId: refund.orderId.toString(),
          paymentAttemptId: attempt._id.toString(),
        },
      });

      providerRefundId = providerRefund.id;
      providerPayload = providerRefund as any;
    } else {
      providerRefundId = providerRefundId ?? `sim_refund_${randomUUID()}`;
      providerPayload = {
        simulated: true,
      };
    }

    const processedRefund = await updateRefundRecordById(refundId, {
      status: RefundStatus.REFUNDED,
      providerRefundId,
      providerPayload,
      processedAt: new Date(),
      failedAt: null,
      nextRetryAt: null,
      lastErrorMessage: null,
      lastErrorCode: null,
    });

    attempt.status = PaymentStatus.REFUNDED;
    await attempt.save();

    if (processedRefund) {
      await appendRefundLog({
        refundId: processedRefund._id,
        orderId: processedRefund.orderId,
        restaurantId: processedRefund.restaurantId,
        branchId: processedRefund.branchId,
        actionType: RefundActionType.COMPLETED,
        status: processedRefund.status,
        message: "Refund completed successfully.",
        metadata: {
          providerRefundId,
        },
      });
      await syncOrderRefundState(processedRefund.orderId);
    }

    return processedRefund;
  } catch (error) {
    const nextRetryAt = new Date(Date.now() + ENV.REFUND_RETRY_DELAY_MS);
    const failedRefund = await updateRefundRecordById(refundId, {
      status: RefundStatus.FAILED,
      failedAt: new Date(),
      nextRetryAt,
      lastErrorMessage: (error as Error)?.message ?? "Refund processing failed",
    });

    await enqueueBackgroundJob({
      type: BackgroundJobType.REFUND_PROCESS,
      dedupeKey: `refund:${refundId}`,
      runAt: nextRetryAt,
      payload: {
        refundId,
      },
    });

    if (failedRefund) {
      await appendRefundLog({
        refundId: failedRefund._id,
        orderId: failedRefund.orderId,
        restaurantId: failedRefund.restaurantId,
        branchId: failedRefund.branchId,
        actionType: RefundActionType.RETRY_SCHEDULED,
        status: failedRefund.status,
        message: failedRefund.lastErrorMessage ?? "Refund failed and was rescheduled.",
        metadata: {
          nextRetryAt,
        },
      });
      await syncOrderRefundState(failedRefund.orderId);
    }

    throw mapProviderError(error, "Refund processing failed");
  }
};

export const queueRefundsForCancelledOrderService = async (input: {
  orderId: string;
  actorType: "admin" | "customer" | "staff" | "system";
  actorId?: Types.ObjectId;
  reason?: string;
}) => {
  const attempts = await listCapturedAttemptsForOrder(input.orderId);
  const refunds = await Promise.all(
    attempts.map((attempt) =>
      createOrGetRefundRecordService({
        paymentAttemptId: attempt._id.toString(),
        actorType: input.actorType,
        actorId: input.actorId,
        idempotencyKey: `refund_${attempt._id.toString()}`,
        reason: input.reason,
      }),
    ),
  );

  await Promise.all(
    refunds.map((refund) => processRefundByIdService(refund._id.toString()).catch(() => refund)),
  );

  return refunds;
};

export const refundPaymentService = async (input: {
  paymentAttemptId: string;
  actorType: "admin" | "customer" | "staff" | "system";
  actorId?: Types.ObjectId;
  idempotencyKey: string;
  reason?: string;
}) => {
  const refund = await createOrGetRefundRecordService(input);
  return processRefundByIdService(refund._id.toString());
};

export const retryPendingRefundsService = async () => ({
  attempted: 0,
  processed: 0,
});

export const listRefundPolicyAndLogsForOrderService = async (orderId: string) => {
  const [policy, logs] = await Promise.all([
    getRefundPolicyForOrderService(orderId),
    findRefundLogsByOrder(orderId),
  ]);

  return {
    policy,
    logs: logs.map((log) => ({
      id: log._id.toString(),
      refundId: log.refundId.toString(),
      orderId: log.orderId.toString(),
      actionType: log.actionType,
      status: log.status,
      message: log.message ?? "",
      metadata: log.metadata ?? {},
      createdAt: log.createdAt,
    })),
  };
};

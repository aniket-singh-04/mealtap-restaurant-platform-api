import Razorpay from "razorpay";
import mongoose from "mongoose";
import crypto, { randomUUID } from "crypto";
import { Types } from "mongoose";
import { ENV } from "../config/env";
import { OrderModel } from "../model/order.model";
import { PaymentAttemptModel } from "../model/paymentAttempt.model";
import { OrderStatus, PaymentCollectionMode, PaymentStatus as OrderPaymentStatus } from "../types/orderTypes";
import {
  PaymentProvider,
  PaymentPurpose,
  PaymentStatus,
} from "../types/paymentTypes";
import { AppError } from "../utils/AppError";
import { emitToBranch, emitToOrder, emitToUser } from "../utils/socket";

const razorpay = ENV.RAZORPAY_KEY_ID && ENV.RAZORPAY_KEY_SECRET
  ? new Razorpay({
      key_id: ENV.RAZORPAY_KEY_ID,
      key_secret: ENV.RAZORPAY_KEY_SECRET,
    })
  : null;

const emitPaymentUpdate = (order: {
  _id: Types.ObjectId;
  branchId: Types.ObjectId;
  userId: Types.ObjectId;
  stateVersion?: number;
  paymentStatus: OrderPaymentStatus;
  paymentSnapshot?: {
    advanceReceived: number;
    remainingDue: number;
  };
}) => {
  const payload = {
    orderId: order._id.toString(),
    stateVersion: order.stateVersion ?? 1,
    paymentStatus: order.paymentStatus,
    advanceReceived: order.paymentSnapshot?.advanceReceived ?? 0,
    remainingDue: order.paymentSnapshot?.remainingDue ?? 0,
  };

  emitToBranch(order.branchId.toString(), "order.payment.updated", payload);
  emitToOrder(order._id.toString(), "order.payment.updated", payload);
  emitToUser(order.userId.toString(), "order.payment.updated", payload);
};

const assertOrderPaymentAccess = (
  actor: Express.AuthUser | undefined,
  order: { userId: Types.ObjectId; branchId: Types.ObjectId; restaurantId: Types.ObjectId },
) => {
  if (!actor) {
    throw new AppError("Unauthorized", 401);
  }

  if (actor.role === "ADMIN") return;
  if (actor._id.toString() === order.userId.toString()) return;
  if (actor.restroId?.toString() === order.restaurantId.toString()) return;
  if ((actor.branchIds ?? []).some((id) => id.toString() === order.branchId.toString())) return;

  throw new AppError("Forbidden", 403);
};

const getDueAmountForPurpose = (
  order: {
    paymentSnapshot?: {
      advanceRequired: number;
      advanceReceived: number;
      remainingDue: number;
    };
    OrderStatus: OrderStatus;
  },
  purpose: PaymentPurpose,
) => {
  if (!order.paymentSnapshot) {
    throw new AppError("Payment snapshot missing on order", 500);
  }

  if (purpose === PaymentPurpose.ADVANCE) {
    return Math.max(order.paymentSnapshot.advanceRequired - order.paymentSnapshot.advanceReceived, 0);
  }

  if (purpose === PaymentPurpose.FINAL_SETTLEMENT) {
    return Math.max(order.paymentSnapshot.remainingDue, 0);
  }

  return 0;
};

export const initiatePaymentService = async (input: {
  actor: Express.AuthUser | undefined;
  orderId: string;
  purpose: PaymentPurpose;
  idempotencyKey: string;
}) => {
  const order = await OrderModel.findById(input.orderId);
  if (!order) {
    throw new AppError("Order not found", 404);
  }

  assertOrderPaymentAccess(input.actor, order);

  if (order.OrderStatus === OrderStatus.CANCELLED) {
    throw new AppError("Cannot pay for cancelled order", 400);
  }

  if (
    input.purpose === PaymentPurpose.ADVANCE &&
    order.paymentSnapshot?.mode !== PaymentCollectionMode.ONLINE_ADVANCE
  ) {
    throw new AppError("Advance payment is not applicable for this order", 400);
  }

  const existingAttempt = await PaymentAttemptModel.findOne({
    idempotencyKey: input.idempotencyKey,
  });
  if (existingAttempt) {
    return existingAttempt;
  }

  const amount = getDueAmountForPurpose(order, input.purpose);
  if (amount <= 0) {
    throw new AppError("No amount due for this payment", 400);
  }

  const providerRefId = razorpay
    ? (
        await razorpay.orders.create({
          amount,
          currency: "INR",
          receipt: `order_${order._id.toString()}_${input.purpose}`,
          notes: {
            orderId: order._id.toString(),
            purpose: input.purpose,
          },
        })
      ).id
    : `sim_${randomUUID()}`;

  const attempt = await PaymentAttemptModel.create({
    orderId: order._id,
    branchId: order.branchId,
    customerId: order.userId,
    provider: PaymentProvider.RAZORPAY,
    purpose: input.purpose,
    idempotencyKey: input.idempotencyKey,
    providerRefId,
    amount,
    currency: "INR",
    status: PaymentStatus.PENDING_CUSTOMER_ACTION,
    metadata: {
      orderId: order._id.toString(),
      purpose: input.purpose,
      simulated: !razorpay,
    },
  });

  return attempt;
};

export const capturePaymentAttemptService = async (input: {
  paymentAttemptId: string;
  providerPaymentId?: string;
  amount?: number;
}) => {
  const session = await mongoose.startSession();
  let updatedOrder: any = null;
  let updatedAttempt: any = null;

  await session.withTransaction(async () => {
    const attempt = await PaymentAttemptModel.findById(input.paymentAttemptId).session(session);
    if (!attempt) {
      throw new AppError("Payment attempt not found", 404);
    }
    if ([PaymentStatus.CAPTURED, PaymentStatus.REFUNDED].includes(attempt.status as PaymentStatus)) {
      updatedAttempt = attempt;
      return;
    }

    const order = await OrderModel.findById(attempt.orderId).session(session);
    if (!order) {
      throw new AppError("Order not found", 404);
    }
    if (order.OrderStatus === OrderStatus.CANCELLED) {
      throw new AppError("Cannot capture payment for cancelled order", 400);
    }
    if (!order.paymentSnapshot) {
      throw new AppError("Payment snapshot missing", 500);
    }

    const amount = input.amount ?? attempt.amount;

    attempt.status = PaymentStatus.CAPTURED;
    attempt.providerPaymentId = input.providerPaymentId ?? attempt.providerPaymentId ?? `captured_${randomUUID()}`;
    attempt.capturedAt = new Date();
    await attempt.save({ session });

    if (attempt.purpose === PaymentPurpose.ADVANCE) {
      order.paymentSnapshot.advanceReceived += amount;
      order.paymentSnapshot.remainingDue = Math.max(order.totalsSnapshot.grandTotal - order.paymentSnapshot.advanceReceived, 0);
      order.paymentStatus =
        order.paymentSnapshot.remainingDue === 0
          ? OrderPaymentStatus.FULLY_SETTLED
          : OrderPaymentStatus.PARTIALLY_SETTLED;
      order.paymentSnapshot.settlementStatus = order.paymentStatus;

      if (
        order.paymentSnapshot.advanceReceived >= order.paymentSnapshot.advanceRequired &&
        order.OrderStatus === OrderStatus.AWAITING_ADVANCE_PAYMENT
      ) {
        order.OrderStatus = OrderStatus.PLACED;
        order.statusHistory.push({
          state: OrderStatus.PLACED,
          actor: "system",
          timestamp: new Date(),
          reason: "Advance payment threshold satisfied",
        });
      }
    }

    if (attempt.purpose === PaymentPurpose.FINAL_SETTLEMENT) {
      order.paymentSnapshot.advanceReceived += amount;
      order.paymentSnapshot.remainingDue = Math.max(order.paymentSnapshot.remainingDue - amount, 0);
      order.paymentStatus =
        order.paymentSnapshot.remainingDue === 0
          ? OrderPaymentStatus.FULLY_SETTLED
          : OrderPaymentStatus.PARTIALLY_SETTLED;
      order.paymentSnapshot.settlementStatus = order.paymentStatus;
    }

    order.stateVersion = (order.stateVersion ?? 1) + 1;
    await order.save({ session });

    updatedOrder = order;
    updatedAttempt = attempt;
  });

  session.endSession();

  if (updatedOrder) {
    emitPaymentUpdate(updatedOrder);
  }

  return updatedAttempt;
};

export const capturePaymentAttemptByProviderRefService = async (input: {
  providerRefId?: string;
  providerPaymentId?: string;
  amount?: number;
}) => {
  const attempt = await PaymentAttemptModel.findOne({
    ...(input.providerRefId ? { providerRefId: input.providerRefId } : {}),
    ...(input.providerPaymentId ? { providerPaymentId: input.providerPaymentId } : {}),
  });

  if (!attempt) {
    throw new AppError("Payment attempt not found", 404);
  }

  return capturePaymentAttemptService({
    paymentAttemptId: attempt._id.toString(),
    providerPaymentId: input.providerPaymentId,
    amount: input.amount,
  });
};

export const markPaymentFailedService = async (input: {
  paymentAttemptId: string;
  code?: string;
  message?: string;
  retryable?: boolean;
}) => {
  const attempt = await PaymentAttemptModel.findById(input.paymentAttemptId);
  if (!attempt) {
    throw new AppError("Payment attempt not found", 404);
  }

  attempt.status = input.retryable ? PaymentStatus.RETRYABLE_FAILED : PaymentStatus.FAILED;
  attempt.lastFailureCode = input.code;
  attempt.lastFailureMessage = input.message;
  attempt.retries += 1;
  await attempt.save();

  return attempt;
};

export const refundPaymentService = async (paymentAttemptId: string) => {
  const attempt = await PaymentAttemptModel.findById(paymentAttemptId);
  if (!attempt) {
    throw new AppError("Payment attempt not found", 404);
  }

  if (attempt.status !== PaymentStatus.CAPTURED) {
    throw new AppError("Only captured payments can be refunded", 400);
  }

  attempt.status = PaymentStatus.REFUNDED;
  await attempt.save();

  const order = await OrderModel.findById(attempt.orderId);
  if (order?.paymentSnapshot) {
    order.paymentStatus = OrderPaymentStatus.REFUNDED;
    order.paymentSnapshot.settlementStatus = OrderPaymentStatus.REFUNDED;
    order.stateVersion = (order.stateVersion ?? 1) + 1;
    await order.save();
    emitPaymentUpdate(order);
  }

  return attempt;
};

export const listPaymentsForOrderService = async (
  actor: Express.AuthUser | undefined,
  orderId: string,
) => {
  const order = await OrderModel.findById(orderId);
  if (!order) {
    throw new AppError("Order not found", 404);
  }

  assertOrderPaymentAccess(actor, order);
  return PaymentAttemptModel.find({ orderId: order._id }).sort({ createdAt: -1 }).lean();
};

export const verifyRazorpayWebhookSignature = (rawBody: string, signature?: string) => {
  if (!ENV.RAZORPAY_WEBHOOK_SECRET) {
    return true;
  }

  if (!signature) {
    throw new AppError("Missing Razorpay signature", 401);
  }

  const digest = crypto
    .createHmac("sha256", ENV.RAZORPAY_WEBHOOK_SECRET)
    .update(rawBody)
    .digest("hex");

  return digest === signature;
};

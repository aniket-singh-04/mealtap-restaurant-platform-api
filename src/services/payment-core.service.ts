import Razorpay from "razorpay";
import mongoose, { type ClientSession } from "mongoose";
import crypto, { randomUUID } from "crypto";
import { Types } from "mongoose";
import { ENV } from "../config/env";
import { OrderModel } from "../model/order.model";
import { PaymentAttemptModel } from "../model/paymentAttempt.model";
import { RefundModel } from "../model/refund.model";
import { RestaurantModel } from "../model/restaurant.model";
import { WebhookEventModel } from "../model/webhookEvent.model";
import {
  OrderStatus,
  PaymentCollectionMode,
  PaymentStatus as OrderPaymentStatus,
  RefundStatus,
} from "../types/orderTypes";
import {
  PaymentFailureSource,
  PaymentProvider,
  PaymentPurpose,
  PaymentStatus,
} from "../types/paymentTypes";
import { AppError } from "../utils/AppError";
import {
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignaturePayload,
} from "../utils/razorpay";
import {
  emitToBranch,
  emitToOrder,
  emitToRestaurant,
  emitToUser,
} from "../utils/socket";

const razorpay = ENV.RAZORPAY_KEY_ID && ENV.RAZORPAY_SECRET
  ? new Razorpay({
      key_id: ENV.RAZORPAY_KEY_ID,
      key_secret: ENV.RAZORPAY_SECRET,
    })
  : null;

const emitPaymentUpdate = (order: {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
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
  emitToRestaurant(order.restaurantId.toString(), "order.payment.updated", payload);
  emitToOrder(order._id.toString(), "order.payment.updated", payload);
  emitToUser(order.userId.toString(), "order.payment.updated", payload);
};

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

const getAcceptanceWindowSeconds = (restaurant?: {
  settings?: { orderAcceptanceWindowSec?: number };
} | null) => restaurant?.settings?.orderAcceptanceWindowSec ?? ENV.ORDER_ACCEPTANCE_TIMEOUT_SEC;

const buildPayloadHash = (rawBody: string) =>
  crypto.createHash("sha256").update(rawBody).digest("hex");

const buildRazorpayReceipt = (input: {
  orderId: Types.ObjectId | string;
  purpose: PaymentPurpose;
}) => {
  const normalizedOrderId = input.orderId.toString().replace(/[^a-zA-Z0-9]/g, "").slice(-24);
  const purposeSuffix =
    input.purpose === PaymentPurpose.FINAL_SETTLEMENT ? "fin" : "adv";

  return `o${normalizedOrderId}_${purposeSuffix}`.slice(0, 40);
};

const isValidRazorpayLinkedAccountId = (value?: string | null) =>
  typeof value === "string" && /^acc_[A-Za-z0-9]{14}$/.test(value);

const recordWebhookEvent = async (input: {
  provider: string;
  eventId: string;
  event: string;
  entityId?: string;
  rawBody: string;
}) => {
  try {
    await WebhookEventModel.create({
      provider: input.provider,
      eventId: input.eventId,
      event: input.event,
      entityId: input.entityId,
      payloadHash: buildPayloadHash(input.rawBody),
      processedAt: new Date(),
    });
    return true;
  } catch (error) {
    const duplicateError = error as { code?: number };
    if (duplicateError.code === 11000) {
      return false;
    }

    throw error;
  }
};

const syncOrderRefundState = async (orderId: Types.ObjectId | string) => {
  const order = await OrderModel.findById(orderId);
  if (!order) {
    return null;
  }

  const refunds = await RefundModel.find({ orderId: order._id }).lean();
  if (!refunds.length) {
    order.refundStatus = RefundStatus.NOT_REQUIRED;
  } else if (refunds.every((refund) => refund.status === RefundStatus.REFUNDED)) {
    order.refundStatus = RefundStatus.REFUNDED;
    order.paymentStatus = OrderPaymentStatus.REFUNDED;
    if (order.paymentSnapshot) {
      order.paymentSnapshot.settlementStatus = OrderPaymentStatus.REFUNDED;
    }
  } else if (refunds.some((refund) => refund.status === RefundStatus.PROCESSING)) {
    order.refundStatus = RefundStatus.PROCESSING;
    order.paymentStatus = OrderPaymentStatus.REFUND_PENDING;
  } else if (refunds.some((refund) => refund.status === RefundStatus.PENDING)) {
    order.refundStatus = RefundStatus.PENDING;
    order.paymentStatus = OrderPaymentStatus.REFUND_PENDING;
  } else if (refunds.some((refund) => refund.status === RefundStatus.FAILED)) {
    order.refundStatus = RefundStatus.FAILED;
  }

  order.stateVersion = (order.stateVersion ?? 1) + 1;
  await order.save();
  emitPaymentUpdate(order);
  return order;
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

const isOnlineUpfrontMode = (mode?: PaymentCollectionMode) =>
  mode === PaymentCollectionMode.ONLINE_ADVANCE || mode === PaymentCollectionMode.ONLINE_FULL;

const buildCheckoutDescription = (input: {
  purpose: PaymentPurpose;
  mode?: PaymentCollectionMode;
}) => {
  if (input.purpose === PaymentPurpose.FINAL_SETTLEMENT) {
    return "Order final settlement";
  }

  if (input.mode === PaymentCollectionMode.ONLINE_FULL) {
    return "Order full payment";
  }

  return "Order advance payment";
};

const buildPlacedAfterPaymentReason = (mode?: PaymentCollectionMode) =>
  mode === PaymentCollectionMode.ONLINE_FULL
    ? "Full online payment completed"
    : "Advance payment threshold satisfied";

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
    !isOnlineUpfrontMode(order.paymentSnapshot?.mode)
  ) {
    throw new AppError("Advance payment is not applicable for this order", 400);
  }

  if (
    input.purpose === PaymentPurpose.FINAL_SETTLEMENT &&
    order.OrderStatus !== OrderStatus.READY
  ) {
    throw new AppError("Final settlement is only available once the order is ready", 400);
  }

  const restaurant = await RestaurantModel.findById(order.restaurantId)
    .select("paymentConnection")
    .lean();

  if (
    !restaurant?.paymentConnection ||
    restaurant.paymentConnection.status !== "ACTIVE" ||
    !restaurant.paymentConnection.chargesEnabled
  ) {
    throw new AppError(
      "This restaurant has not completed online payment onboarding yet",
      409,
    );
  }

  const paymentConnection = restaurant.paymentConnection;
  const transferAccountId = isValidRazorpayLinkedAccountId(
    paymentConnection.routeAccountId,
  )
    ? paymentConnection.routeAccountId
    : undefined;

  const existingAttempt = await PaymentAttemptModel.findOne({
    idempotencyKey: input.idempotencyKey,
  });
  if (existingAttempt) {
    return {
      paymentAttempt: existingAttempt,
      checkout: {
        keyId: ENV.RAZORPAY_KEY_ID,
        amount: existingAttempt.amount,
        currency: existingAttempt.currency,
        orderId: existingAttempt.providerOrderId ?? existingAttempt.providerRefId,
        description: buildCheckoutDescription({
          purpose: input.purpose,
          mode: order.paymentSnapshot?.mode,
        }),
      },
    };
  }

  const activeAttempt = await PaymentAttemptModel.findOne({
    orderId: order._id,
    purpose: input.purpose,
    status: {
      $in: [
        PaymentStatus.INITIATED,
        PaymentStatus.PENDING_CUSTOMER_ACTION,
        PaymentStatus.AUTHORIZED,
      ],
    },
  });

  if (activeAttempt) {
    throw new AppError("A payment attempt is already pending for this order", 409);
  }

  const amount = getDueAmountForPurpose(order, input.purpose);
  if (amount <= 0) {
    throw new AppError("No amount due for this payment", 400);
  }

  const providerOrderId = razorpay
    ? await (async () => {
        try {
          const razorpayOrder = await (razorpay as any).orders.create({
            amount,
            currency: "INR",
            receipt: buildRazorpayReceipt({
              orderId: order._id,
              purpose: input.purpose,
            }),
            notes: {
              orderId: order._id.toString(),
              purpose: input.purpose,
              routeAccountId: transferAccountId ?? "",
            },
            ...(transferAccountId
              ? {
                  transfers: [
                    {
                      account: transferAccountId,
                      amount,
                      currency: "INR",
                      notes: {
                        orderId: order._id.toString(),
                        purpose: input.purpose,
                      },
                    },
                  ],
                }
              : {}),
          });

          return razorpayOrder.id;
        } catch (error) {
          throw mapProviderError(error, "Unable to initiate online payment");
        }
      })()
    : `sim_${randomUUID()}`;

  const attempt = await PaymentAttemptModel.create({
    orderId: order._id,
    branchId: order.branchId,
    customerId: order.userId,
    provider: PaymentProvider.RAZORPAY,
    purpose: input.purpose,
    idempotencyKey: input.idempotencyKey,
    providerRefId: providerOrderId,
    providerOrderId,
    amount,
    currency: "INR",
    status: PaymentStatus.PENDING_CUSTOMER_ACTION,
    metadata: {
      orderId: order._id.toString(),
      purpose: input.purpose,
      simulated: !razorpay,
    },
  });

  return {
    paymentAttempt: attempt,
    checkout: {
      keyId: ENV.RAZORPAY_KEY_ID,
      amount,
      currency: "INR",
      orderId: providerOrderId,
      name: ENV.APP_NAME,
      description: buildCheckoutDescription({
        purpose: input.purpose,
        mode: order.paymentSnapshot?.mode,
      }),
      notes: {
        orderId: order._id.toString(),
        purpose: input.purpose,
      },
    },
  };
};

export const capturePaymentAttemptService = async (input: {
  actor?: Express.AuthUser;
  paymentAttemptId: string;
  providerOrderId?: string;
  providerPaymentId?: string;
  providerSignature?: string;
  amount?: number;
  providerPayload?: Record<string, unknown>;
  skipSignatureVerification?: boolean;
}) => {
  const session = await mongoose.startSession();
  let updatedOrder: any = null;
  let updatedAttempt: any = null;

  await session.withTransaction(async () => {
    const attempt = await PaymentAttemptModel.findById(input.paymentAttemptId).session(session);
    if (!attempt) {
      throw new AppError("Payment attempt not found", 404);
    }

    if (attempt.status === PaymentStatus.CAPTURED) {
      if (
        !input.providerPaymentId ||
        !attempt.providerPaymentId ||
        attempt.providerPaymentId === input.providerPaymentId
      ) {
        updatedAttempt = attempt;
        return;
      }

      throw new AppError("This payment attempt was already captured with another payment id", 409);
    }

    if (attempt.status === PaymentStatus.REFUNDED) {
      updatedAttempt = attempt;
      return;
    }

    const providerOrderId = input.providerOrderId ?? attempt.providerOrderId ?? attempt.providerRefId;
    if (!providerOrderId) {
      throw new AppError("Provider order id is missing for this payment attempt", 400);
    }

    if (!input.skipSignatureVerification) {
      if (!input.providerPaymentId || !input.providerSignature) {
        throw new AppError("Payment verification details are required", 400);
      }

      const isValidSignature = verifyRazorpayPaymentSignature({
        orderId: providerOrderId,
        paymentId: input.providerPaymentId,
        signature: input.providerSignature,
      });

      if (!isValidSignature) {
        attempt.status = PaymentStatus.FAILED;
        attempt.failureSource = PaymentFailureSource.SIGNATURE_VERIFICATION;
        attempt.lastFailureMessage = "Payment signature mismatch";
        attempt.retries += 1;
        await attempt.save({ session });
        throw new AppError("Invalid payment signature", 401);
      }
    }

    if (input.providerPaymentId) {
      const duplicateAttempt = await PaymentAttemptModel.findOne({
        providerPaymentId: input.providerPaymentId,
        _id: { $ne: attempt._id },
      }).session(session);

      if (duplicateAttempt) {
        throw new AppError("This payment id is already linked to another order", 409);
      }
    }

    const order = await OrderModel.findById(attempt.orderId).session(session);
    if (!order) {
      throw new AppError("Order not found", 404);
    }
    if (input.actor) {
      assertOrderPaymentAccess(input.actor, order);
    }
    if (order.OrderStatus === OrderStatus.CANCELLED) {
      throw new AppError("Cannot capture payment for cancelled order", 400);
    }
    if (!order.paymentSnapshot) {
      throw new AppError("Payment snapshot missing", 500);
    }

    const amount = input.amount ?? attempt.amount;
    const restaurant = await RestaurantModel.findById(order.restaurantId)
      .select("settings.orderAcceptanceWindowSec")
      .lean()
      .session(session);

    attempt.status = PaymentStatus.CAPTURED;
    attempt.providerOrderId = providerOrderId;
    attempt.providerRefId = providerOrderId;
    attempt.providerPaymentId = input.providerPaymentId ?? attempt.providerPaymentId ?? `captured_${randomUUID()}`;
    attempt.providerSignature = input.providerSignature ?? attempt.providerSignature;
    attempt.verifiedAt = new Date();
    attempt.providerPayload = {
      ...(attempt.providerPayload ?? {}),
      ...(input.providerPayload ?? {}),
    };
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
        order.acceptanceDeadlineAt = new Date(
          Date.now() + getAcceptanceWindowSeconds(restaurant) * 1000,
        );
        order.acceptanceExpiredAt = undefined;
        order.statusHistory.push({
          state: OrderStatus.PLACED,
          actor: "system",
          timestamp: new Date(),
          reason: buildPlacedAfterPaymentReason(order.paymentSnapshot.mode),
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
      order.paymentSnapshot.readyForSettlement = order.paymentSnapshot.remainingDue > 0;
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
  providerOrderId?: string;
  providerPaymentId?: string;
  amount?: number;
  providerPayload?: Record<string, unknown>;
}) => {
  const attempt = await PaymentAttemptModel.findOne({
    ...(input.providerRefId ? { providerRefId: input.providerRefId } : {}),
    ...(input.providerOrderId ? { providerOrderId: input.providerOrderId } : {}),
    ...(input.providerPaymentId ? { providerPaymentId: input.providerPaymentId } : {}),
  });

  if (!attempt) {
    throw new AppError("Payment attempt not found", 404);
  }

  return capturePaymentAttemptService({
    paymentAttemptId: attempt._id.toString(),
    providerOrderId: input.providerOrderId ?? input.providerRefId,
    providerPaymentId: input.providerPaymentId,
    amount: input.amount,
    providerPayload: input.providerPayload,
    skipSignatureVerification: true,
  });
};

export const markPaymentFailedService = async (input: {
  paymentAttemptId: string;
  code?: string;
  message?: string;
  retryable?: boolean;
  failureSource?: PaymentFailureSource;
}) => {
  const attempt = await PaymentAttemptModel.findById(input.paymentAttemptId);
  if (!attempt) {
    throw new AppError("Payment attempt not found", 404);
  }

  attempt.status = input.retryable ? PaymentStatus.RETRYABLE_FAILED : PaymentStatus.FAILED;
  attempt.failureSource = input.failureSource ?? PaymentFailureSource.CUSTOMER;
  attempt.lastFailureCode = input.code;
  attempt.lastFailureMessage = input.message;
  attempt.retries += 1;
  await attempt.save();

  return attempt;
};

export const createOrGetRefundRecordService = async (input: {
  paymentAttemptId: string;
  actorType: "admin" | "customer" | "staff" | "system";
  actorId?: Types.ObjectId;
  idempotencyKey: string;
  reason?: string;
  session?: ClientSession;
}) => {
  const existingRefund = await RefundModel.findOne({
    $or: [
      { paymentAttemptId: input.paymentAttemptId },
      { idempotencyKey: input.idempotencyKey },
    ],
  }).session(input.session ?? null);

  if (existingRefund) {
    return existingRefund;
  }

  const attempt = await PaymentAttemptModel.findById(input.paymentAttemptId).session(input.session ?? null);
  if (!attempt) {
    throw new AppError("Payment attempt not found", 404);
  }

  if (attempt.status !== PaymentStatus.CAPTURED) {
    throw new AppError("Only captured payments can be refunded", 400);
  }

  const payload = {
    paymentAttemptId: attempt._id,
    orderId: attempt.orderId,
    provider: attempt.provider,
    amount: attempt.amount,
    currency: attempt.currency,
    status: RefundStatus.PENDING,
    idempotencyKey: input.idempotencyKey,
    initiatedByActorType: input.actorType,
    initiatedByActorId: input.actorId,
    reason: input.reason,
    nextRetryAt: new Date(),
  };

  if (input.session) {
    const [created] = await RefundModel.create([payload], { session: input.session });
    return created;
  }

  return RefundModel.create(payload);
};

export const processRefundByIdService = async (refundId: string) => {
  const refundable = await RefundModel.findOneAndUpdate(
    {
      _id: refundId,
      status: { $in: [RefundStatus.PENDING, RefundStatus.FAILED] },
      nextRetryAt: { $lte: new Date() },
    },
    {
      $set: {
        status: RefundStatus.PROCESSING,
      },
      $inc: {
        retryCount: 1,
      },
    },
    { new: true },
  );

  if (!refundable) {
    return RefundModel.findById(refundId);
  }

  const attempt = await PaymentAttemptModel.findById(refundable.paymentAttemptId);
  if (!attempt) {
    throw new AppError("Payment attempt not found", 404);
  }

  try {
    if (razorpay && attempt.providerPaymentId) {
      const providerRefund = await razorpay.payments.refund(attempt.providerPaymentId, {
        amount: refundable.amount,
        notes: {
          orderId: refundable.orderId.toString(),
          paymentAttemptId: attempt._id.toString(),
        },
      });

      refundable.providerRefundId = providerRefund.id;
      refundable.providerPayload = providerRefund;
    } else {
      refundable.providerRefundId = refundable.providerRefundId ?? `sim_refund_${randomUUID()}`;
      refundable.providerPayload = {
        simulated: true,
      };
    }

    refundable.status = RefundStatus.REFUNDED;
    refundable.processedAt = new Date();
    refundable.nextRetryAt = undefined;
    refundable.lastErrorCode = undefined;
    refundable.lastErrorMessage = undefined;
    await refundable.save();

    attempt.status = PaymentStatus.REFUNDED;
    await attempt.save();
    await syncOrderRefundState(attempt.orderId);
    return refundable;
  } catch (error) {
    refundable.status = RefundStatus.FAILED;
    refundable.failedAt = new Date();
    refundable.nextRetryAt = new Date(Date.now() + ENV.REFUND_RETRY_DELAY_MS);
    refundable.lastErrorMessage = (error as Error)?.message ?? "Refund processing failed";
    await refundable.save();
    await syncOrderRefundState(refundable.orderId);
    throw mapProviderError(error, "Refund processing failed");
  }
};

export const queueRefundsForCancelledOrderService = async (input: {
  orderId: string;
  actorType: "admin" | "customer" | "staff" | "system";
  actorId?: Types.ObjectId;
  reason?: string;
}) => {
  const attempts = await PaymentAttemptModel.find({
    orderId: input.orderId,
    status: PaymentStatus.CAPTURED,
  }).lean();

  const refunds = await Promise.all(
    attempts.map(async (attempt) => {
      const refund = await createOrGetRefundRecordService({
        paymentAttemptId: attempt._id.toString(),
        actorType: input.actorType,
        actorId: input.actorId,
        idempotencyKey: `refund_${attempt._id.toString()}`,
        reason: input.reason,
      });
      if (!refund) {
        throw new AppError("Refund record could not be created", 500);
      }

      return processRefundByIdService(refund._id.toString()).catch(() => refund);
    }),
  );

  if (refunds.length) {
    await syncOrderRefundState(input.orderId);
  }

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
  if (!refund) {
    throw new AppError("Refund record could not be created", 500);
  }
  return processRefundByIdService(refund._id.toString());
};

export const retryPendingRefundsService = async () => {
  const dueRefunds = await RefundModel.find({
    status: { $in: [RefundStatus.PENDING, RefundStatus.FAILED] },
    nextRetryAt: { $lte: new Date() },
  })
    .sort({ createdAt: 1 })
    .limit(25)
    .lean();

  const results = await Promise.allSettled(
    dueRefunds.map((refund) => processRefundByIdService(refund._id.toString())),
  );

  return {
    attempted: dueRefunds.length,
    processed: results.filter((result) => result.status === "fulfilled").length,
  };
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
  const [payments, refunds] = await Promise.all([
    PaymentAttemptModel.find({ orderId: order._id }).sort({ createdAt: -1 }).lean(),
    RefundModel.find({ orderId: order._id }).sort({ createdAt: -1 }).lean(),
  ]);

  return payments.map((payment) => ({
    ...payment,
    refunds: refunds.filter(
      (refund) => refund.paymentAttemptId.toString() === payment._id.toString(),
    ),
  }));
};

export const verifyRazorpayWebhookSignature = (rawBody: string, signature?: string) => {
  if (!signature) {
    throw new AppError("Missing Razorpay signature", 401);
  }

  return verifyRazorpayWebhookSignaturePayload({
    rawBody,
    signature,
  });
};

export const handleRazorpayWebhookEventService = async (input: {
  rawBody: string;
  signature?: string;
  eventId?: string;
  payload: any;
}) => {
  if (!verifyRazorpayWebhookSignature(input.rawBody, input.signature)) {
    throw new AppError("Invalid Razorpay signature", 401);
  }

  const event = input.payload?.event;
  const paymentEntity = input.payload?.payload?.payment?.entity;
  const refundEntity = input.payload?.payload?.refund?.entity;
  const entityId = refundEntity?.id ?? paymentEntity?.id ?? paymentEntity?.order_id;
  const eventId = input.eventId ?? `${event}:${entityId ?? buildPayloadHash(input.rawBody)}`;

  const shouldProcess = await recordWebhookEvent({
    provider: PaymentProvider.RAZORPAY,
    eventId,
    event,
    entityId,
    rawBody: input.rawBody,
  });

  if (!shouldProcess) {
    return { duplicate: true };
  }

  if (event === "payment.captured" && paymentEntity) {
    await capturePaymentAttemptByProviderRefService({
      providerOrderId: paymentEntity.order_id,
      providerPaymentId: paymentEntity.id,
      amount: paymentEntity.amount,
      providerPayload: paymentEntity,
    });
  }

  if (event === "payment.failed" && paymentEntity) {
    const matchingAttempt = await PaymentAttemptModel.findOne({
      providerOrderId: paymentEntity.order_id,
    });

    if (matchingAttempt?._id) {
      await markPaymentFailedService({
        paymentAttemptId: matchingAttempt._id.toString(),
        code: paymentEntity.error_code,
        message: paymentEntity.error_description,
        retryable: true,
        failureSource: PaymentFailureSource.WEBHOOK,
      });
    }
  }

  if ((event === "refund.processed" || event === "refund.created") && refundEntity) {
    const refund = await RefundModel.findOne({
      providerRefundId: refundEntity.id,
    });

    if (refund) {
      refund.status = event === "refund.processed" ? RefundStatus.REFUNDED : RefundStatus.PROCESSING;
      refund.providerPayload = refundEntity;
      if (event === "refund.processed") {
        refund.processedAt = new Date();
      }
      await refund.save();
      await syncOrderRefundState(refund.orderId);
    }
  }

  if (event === "refund.failed" && refundEntity) {
    const refund = await RefundModel.findOne({
      providerRefundId: refundEntity.id,
    });

    if (refund) {
      refund.status = RefundStatus.FAILED;
      refund.providerPayload = refundEntity;
      refund.lastErrorMessage = refundEntity?.error_description ?? "Refund failed";
      refund.nextRetryAt = new Date(Date.now() + ENV.REFUND_RETRY_DELAY_MS);
      await refund.save();
      await syncOrderRefundState(refund.orderId);
    }
  }

  return { duplicate: false };
};

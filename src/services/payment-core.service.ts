import Razorpay from "razorpay";
import mongoose from "mongoose";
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
import { UserRole } from "../types/userType";
import { BackgroundJobType } from "../types/platformTypes";
import { enqueueBackgroundJob } from "../repositories/background-job.repository";
import {
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignaturePayload,
} from "../utils/razorpay";
import { syncOrderRefundState as syncOrderRefundStateShared } from "./payment-state.service";
import {
  createOrGetRefundRecordService as createOrGetRefundRecordDomainService,
  listRefundPolicyAndLogsForOrderService,
  processRefundByIdService as processRefundByIdDomainService,
  queueRefundsForCancelledOrderService as queueRefundsForCancelledOrderDomainService,
  refundPaymentService as refundPaymentDomainService,
  retryPendingRefundsService as retryPendingRefundsDomainService,
} from "./refund.service";

const razorpay = ENV.RAZORPAY_KEY_ID && ENV.RAZORPAY_SECRET
  ? new Razorpay({
      key_id: ENV.RAZORPAY_KEY_ID,
      key_secret: ENV.RAZORPAY_SECRET,
    })
  : null;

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

const ROUTE_PRODUCT_WEBHOOK_EVENTS = new Set([
  "product.route.under_review",
  "product.route.needs_clarification",
  "product.route.activated",
]);

const normalizeRouteRequirement = (value: unknown) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;
  const normalizedEntries = Object.entries(record)
    .map(([key, entryValue]) => [
      key,
      typeof entryValue === "string" ? entryValue.trim() : entryValue,
    ] as const)
    .filter(([, entryValue]) => entryValue !== undefined && entryValue !== "");

  if (normalizedEntries.length === 0) {
    return null;
  }

  return Object.fromEntries(normalizedEntries);
};

const normalizeRouteRequirements = (value: unknown) => {
  if (Array.isArray(value)) {
    return value
      .map((entry) => normalizeRouteRequirement(entry))
      .filter((entry): entry is Record<string, unknown> => entry !== null);
  }

  const requirement = normalizeRouteRequirement(value);
  return requirement ? [requirement] : [];
};

const getRouteProductActivationStatus = (event: string, routeProductEntity: any) => {
  if (
    typeof routeProductEntity?.activation_status === "string" &&
    routeProductEntity.activation_status.trim()
  ) {
    return routeProductEntity.activation_status;
  }

  if (event === "product.route.activated") {
    return "activated";
  }

  if (event === "product.route.needs_clarification") {
    return "needs_clarification";
  }

  if (event === "product.route.under_review") {
    return "under_review";
  }

  return "requested";
};

const setRestaurantPaymentConnectionFields = (
  restaurant: any,
  patch: Record<string, unknown>,
) => {
  if (
    !restaurant.paymentConnection ||
    typeof restaurant.paymentConnection !== "object" ||
    Array.isArray(restaurant.paymentConnection)
  ) {
    restaurant.set("paymentConnection", {});
  }

  for (const [field, value] of Object.entries(patch)) {
    if (value === undefined) {
      continue;
    }

    restaurant.set(`paymentConnection.${field}`, value);
  }
};

const getRestaurantPaymentConnectionLifecycleStatus = (restaurant: any) =>
  restaurant.paymentConnection?.lifecycleStatus === "INACTIVE"
    ? "INACTIVE"
    : "ENABLED";

const syncRestaurantPaymentConnectionFromRouteProduct = (
  restaurant: any,
  routeProductEntity: any,
  event: string,
) => {
  const activationStatus = getRouteProductActivationStatus(event, routeProductEntity);
  const isActive = activationStatus.toLowerCase() === "activated";

  setRestaurantPaymentConnectionFields(restaurant, {
    provider: "RAZORPAY_ROUTE",
    lifecycleStatus: getRestaurantPaymentConnectionLifecycleStatus(restaurant),
    ...(typeof routeProductEntity?.account_id === "string"
      ? { routeAccountId: routeProductEntity.account_id }
      : {}),
    ...(typeof routeProductEntity?.id === "string"
      ? { productConfigId: routeProductEntity.id }
      : {}),
    activationStatus,
    status: isActive ? "ACTIVE" : "PENDING",
    chargesEnabled: isActive,
    payoutsEnabled: isActive,
    requirements: normalizeRouteRequirements(routeProductEntity?.requirements),
    lastSyncedAt: new Date(),
  });
};

type WebhookProcessingStatus = "PROCESSING" | "PROCESSED" | "FAILED";

const normalizeWebhookError = (error: unknown) =>
  error instanceof Error ? error.message.slice(0, 1000) : "Webhook processing failed";

const recordWebhookEvent = async (input: {
  provider: string;
  eventId: string;
  event: string;
  entityId?: string;
  rawBody: string;
}) => {
  const now = new Date();
  const payloadHash = buildPayloadHash(input.rawBody);

  try {
    await WebhookEventModel.create({
      provider: input.provider,
      eventId: input.eventId,
      event: input.event,
      entityId: input.entityId,
      payloadHash,
      status: "PROCESSING",
      processingStartedAt: now,
    });
    return true;
  } catch (error) {
    const duplicateError = error as { code?: number };
    if (duplicateError.code === 11000) {
      const existing = await WebhookEventModel.findOne({ eventId: input.eventId });
      const status = (existing as any)?.status as WebhookProcessingStatus | undefined;
      const staleProcessing =
        status === "PROCESSING" &&
        existing?.processingStartedAt instanceof Date &&
        Date.now() - existing.processingStartedAt.getTime() > 5 * 60 * 1000;

      if (existing && (status === "FAILED" || staleProcessing)) {
        const retry = await WebhookEventModel.updateOne(
          { _id: existing._id, status },
          {
            $set: {
              provider: input.provider,
              event: input.event,
              entityId: input.entityId,
              payloadHash,
              status: "PROCESSING",
              processingStartedAt: now,
            },
            $unset: {
              processedAt: "",
              failedAt: "",
              lastError: "",
            },
          },
        );

        return retry.matchedCount > 0;
      }

      return false;
    }

    throw error;
  }
};

const markWebhookEventProcessed = async (eventId: string) => {
  await WebhookEventModel.updateOne(
    { eventId },
    {
      $set: {
        status: "PROCESSED",
        processedAt: new Date(),
      },
      $unset: {
        failedAt: "",
        lastError: "",
      },
    },
  );
};

const markWebhookEventFailed = async (eventId: string, error: unknown) => {
  await WebhookEventModel.updateOne(
    { eventId },
    {
      $set: {
        status: "FAILED",
        failedAt: new Date(),
        lastError: normalizeWebhookError(error),
      },
    },
  );
};

const syncOrderRefundState = syncOrderRefundStateShared;

const assertOrderPaymentAccess = (
  actor: Express.AuthUser | undefined,
  order: { userId: Types.ObjectId; branchId: Types.ObjectId; restaurantId: Types.ObjectId },
) => {
  if (!actor) {
    throw new AppError("Unauthorized", 401);
  }

  if (actor.role === UserRole.ADMIN) return;
  if (actor._id.toString() === order.userId.toString()) return;
  if (
    actor.role === UserRole.RESTRO_OWNER &&
    actor.restroId?.toString() === order.restaurantId.toString()
  ) {
    return;
  }
  if (
    [UserRole.BRANCH_OWNER, UserRole.STAFF].includes(actor.role) &&
    (!actor.restroId || actor.restroId.toString() === order.restaurantId.toString()) &&
    (actor.branchIds ?? []).some((id) => id.toString() === order.branchId.toString())
  ) {
    return;
  }

  throw new AppError("Forbidden", 403);
};

const assertRestaurantManagerPaymentAccess = (
  actor: Express.AuthUser | undefined,
  order: { branchId: Types.ObjectId; restaurantId: Types.ObjectId },
) => {
  if (!actor) {
    throw new AppError("Unauthorized", 401);
  }

  if (actor.role === UserRole.ADMIN) return;

  if (
    actor.role === UserRole.RESTRO_OWNER &&
    actor.restroId?.toString() === order.restaurantId.toString()
  ) {
    return;
  }

  if (
    actor.role === UserRole.BRANCH_OWNER &&
    (!actor.restroId || actor.restroId.toString() === order.restaurantId.toString()) &&
    (actor.branchIds ?? []).some((id) => id.toString() === order.branchId.toString())
  ) {
    return;
  }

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
  if (!Types.ObjectId.isValid(input.orderId)) {
    throw new AppError("Invalid orderId", 400);
  }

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

  const isLifecycleInactive =
    restaurant?.paymentConnection?.lifecycleStatus === "INACTIVE";

  if (isLifecycleInactive) {
    throw new AppError(
      "This restaurant has temporarily disabled its Route payment connection.",
      409,
    );
  }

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
    if (
      existingAttempt.orderId.toString() !== order._id.toString() ||
      existingAttempt.purpose !== input.purpose
    ) {
      throw new AppError("Idempotency-Key has already been used for another payment", 409);
    }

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

  if (!transferAccountId) {
    throw new AppError(
      "This restaurant payment connection is misconfigured. Sync the Route onboarding status before taking online payments.",
      409,
    );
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
            partial_payment: false,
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
                  transfers: (() => {
                    const commissionBps = ENV.PLATFORM_COMMISSION_BPS;
                    const platformCommission = commissionBps > 0
                      ? Math.round((amount * commissionBps) / 10000)
                      : 0;
                    const transferAmount = amount - platformCommission;

                    return [
                      {
                        account: transferAccountId,
                        amount: transferAmount,
                        currency: "INR",
                        notes: {
                          orderId: order._id.toString(),
                          purpose: input.purpose,
                          ...(platformCommission > 0
                            ? { platformCommission: platformCommission.toString() }
                            : {}),
                        },
                        on_hold: true,
                      },
                    ];
                  })(),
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
  if (!Types.ObjectId.isValid(input.paymentAttemptId)) {
    throw new AppError("Invalid paymentId", 400);
  }

  const session = await mongoose.startSession();
  let updatedAttempt: any = null;
  let signatureMismatch = false;
  let cancelledOrderIdForRefund: string | null = null;

  try {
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

      const expectedProviderOrderId = attempt.providerOrderId ?? attempt.providerRefId;
      if (
        input.providerOrderId &&
        expectedProviderOrderId &&
        input.providerOrderId !== expectedProviderOrderId
      ) {
        throw new AppError("Provider order id does not match this payment attempt", 400);
      }

      const providerOrderId = expectedProviderOrderId ?? input.providerOrderId;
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
          signatureMismatch = true;
          return;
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
      if (order.OrderStatus === OrderStatus.CANCELLED && !input.skipSignatureVerification) {
        throw new AppError("Cannot capture payment for cancelled order", 400);
      }
      if (!order.paymentSnapshot) {
        throw new AppError("Payment snapshot missing", 500);
      }

      const amount = input.skipSignatureVerification
        ? (input.amount ?? attempt.amount)
        : attempt.amount;
      if (!Number.isFinite(amount) || amount <= 0 || amount !== attempt.amount) {
        throw new AppError("Payment amount does not match expected payment attempt amount", 400);
      }

      if (
        order.OrderStatus !== OrderStatus.CANCELLED &&
        order.paymentSnapshot.remainingDue <= 0
      ) {
        throw new AppError("Order is already fully settled", 409);
      }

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

      if (order.OrderStatus === OrderStatus.CANCELLED) {
        order.paymentSnapshot.advanceReceived += amount;
        order.paymentStatus = OrderPaymentStatus.REFUND_PENDING;
        order.paymentSnapshot.settlementStatus = OrderPaymentStatus.REFUND_PENDING;
        order.paymentSnapshot.readyForSettlement = false;
        order.refundStatus = RefundStatus.PENDING;
        cancelledOrderIdForRefund = order._id.toString();
      } else {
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
      }

      order.stateVersion = (order.stateVersion ?? 1) + 1;
      await order.save({ session });

      updatedAttempt = attempt;
    });
  } finally {
    await session.endSession();
  }

  if (signatureMismatch) {
    throw new AppError("Invalid payment signature", 401);
  }

  if (cancelledOrderIdForRefund) {
    await queueRefundsForCancelledOrderDomainService({
      orderId: cancelledOrderIdForRefund,
      actorType: "system",
      reason: "Late payment captured after order cancellation",
    });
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
  let attempt = input.providerPaymentId
    ? await PaymentAttemptModel.findOne({ providerPaymentId: input.providerPaymentId })
    : null;

  if (!attempt) {
    const referenceFilters = [
      ...(input.providerOrderId ? [{ providerOrderId: input.providerOrderId }] : []),
      ...(input.providerRefId ? [{ providerRefId: input.providerRefId }] : []),
    ];

    if (referenceFilters.length === 0) {
      if (input.providerPaymentId) {
        throw new AppError("Payment attempt not found", 404);
      }

      throw new AppError("Provider payment reference is required", 400);
    }

    attempt = await PaymentAttemptModel.findOne({ $or: referenceFilters });
  }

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
  actor?: Express.AuthUser;
  paymentAttemptId: string;
  code?: string;
  message?: string;
  retryable?: boolean;
  failureSource?: PaymentFailureSource;
  system?: boolean;
}) => {
  if (!Types.ObjectId.isValid(input.paymentAttemptId)) {
    throw new AppError("Invalid paymentId", 400);
  }

  const attempt = await PaymentAttemptModel.findById(input.paymentAttemptId);
  if (!attempt) {
    throw new AppError("Payment attempt not found", 404);
  }

  const order = await OrderModel.findById(attempt.orderId);
  if (!order) {
    throw new AppError("Order not found", 404);
  }

  if (!input.system) {
    assertOrderPaymentAccess(input.actor, order);
  }

  if ([PaymentStatus.CAPTURED, PaymentStatus.REFUNDED].includes(attempt.status)) {
    return attempt;
  }

  attempt.status = input.retryable ? PaymentStatus.RETRYABLE_FAILED : PaymentStatus.FAILED;
  attempt.failureSource = input.failureSource ?? PaymentFailureSource.CUSTOMER;
  attempt.lastFailureCode = input.code;
  attempt.lastFailureMessage = input.message;
  attempt.retries += 1;
  await attempt.save();

  return attempt;
};

export const createOrGetRefundRecordService = createOrGetRefundRecordDomainService;
export const processRefundByIdService = processRefundByIdDomainService;
export const queueRefundsForCancelledOrderService = queueRefundsForCancelledOrderDomainService;
export const refundPaymentService = async (input: {
  actor?: Express.AuthUser;
  paymentAttemptId: string;
  actorType: "admin" | "customer" | "staff" | "system";
  actorId?: Types.ObjectId;
  idempotencyKey: string;
  reason?: string;
}) => {
  if (!Types.ObjectId.isValid(input.paymentAttemptId)) {
    throw new AppError("Invalid paymentId", 400);
  }

  const attempt = await PaymentAttemptModel.findById(input.paymentAttemptId);
  if (!attempt) {
    throw new AppError("Payment attempt not found", 404);
  }

  const order = await OrderModel.findById(attempt.orderId);
  if (!order) {
    throw new AppError("Order not found", 404);
  }

  assertRestaurantManagerPaymentAccess(input.actor, order);

  return refundPaymentDomainService({
    paymentAttemptId: input.paymentAttemptId,
    actorType: input.actorType,
    actorId: input.actorId,
    idempotencyKey: input.idempotencyKey,
    reason: input.reason,
  });
};
export const retryPendingRefundsService = retryPendingRefundsDomainService;

export const listPaymentsForOrderService = async (
  actor: Express.AuthUser | undefined,
  orderId: string,
) => {
  if (!Types.ObjectId.isValid(orderId)) {
    throw new AppError("Invalid orderId", 400);
  }

  const order = await OrderModel.findById(orderId);
  if (!order) {
    throw new AppError("Order not found", 404);
  }

  assertOrderPaymentAccess(actor, order);
  const [payments, refunds] = await Promise.all([
    PaymentAttemptModel.find({ orderId: order._id }).sort({ createdAt: -1 }).lean(),
    RefundModel.find({ orderId: order._id }).sort({ createdAt: -1 }).lean(),
  ]);

  const refundDetails = await listRefundPolicyAndLogsForOrderService(orderId);

  return {
    payments: payments.map((payment) => ({
      ...payment,
      refunds: refunds.filter(
        (refund) => refund.paymentAttemptId.toString() === payment._id.toString(),
      ),
    })),
    refundPolicy: refundDetails.policy,
    refundLogs: refundDetails.logs,
  };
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
  const routeProductEntity = input.payload?.payload?.product?.entity;
  const entityId =
    refundEntity?.id ??
    paymentEntity?.id ??
    paymentEntity?.order_id ??
    routeProductEntity?.id ??
    routeProductEntity?.account_id;
  const eventId =
    input.eventId ??
    `${event ?? "unknown"}:${entityId ?? "unknown"}:${buildPayloadHash(input.rawBody)}`;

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

  try {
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
          system: true,
        });
      }
    }

    if ((event === "refund.processed" || event === "refund.created") && refundEntity) {
      const refund = await RefundModel.findOne({
        providerRefundId: refundEntity.id,
      });

      if (refund) {
        if (event === "refund.processed") {
          refund.status = RefundStatus.REFUNDED;
          refund.providerPayload = refundEntity;
          refund.processedAt = new Date();
          await refund.save();
          await PaymentAttemptModel.updateOne(
            { _id: refund.paymentAttemptId },
            { $set: { status: PaymentStatus.REFUNDED } },
          );
          await syncOrderRefundState(refund.orderId);
        } else if (
          refund.status === RefundStatus.PENDING ||
          refund.status === RefundStatus.FAILED
        ) {
          refund.status = RefundStatus.PROCESSING;
          refund.providerPayload = refundEntity;
          await refund.save();
          await syncOrderRefundState(refund.orderId);
        }
      }
    }

    if (event === "refund.failed" && refundEntity) {
      const refund = await RefundModel.findOne({
        providerRefundId: refundEntity.id,
      });

      if (refund && refund.status !== RefundStatus.REFUNDED) {
        const nextRetryAt = new Date(Date.now() + ENV.REFUND_RETRY_DELAY_MS);
        refund.status = RefundStatus.FAILED;
        refund.providerPayload = refundEntity;
        refund.lastErrorMessage = refundEntity?.error_description ?? "Refund failed";
        refund.nextRetryAt = nextRetryAt;
        await refund.save();
        await enqueueBackgroundJob({
          type: BackgroundJobType.REFUND_PROCESS,
          dedupeKey: `refund:${refund._id.toString()}`,
          runAt: nextRetryAt,
          payload: {
            refundId: refund._id.toString(),
          },
          resetIfCompleted: true,
        });
        await syncOrderRefundState(refund.orderId);
      }
    }

    if (ROUTE_PRODUCT_WEBHOOK_EVENTS.has(event) && routeProductEntity) {
      const productConfigId =
        typeof routeProductEntity.id === "string" ? routeProductEntity.id : undefined;
      const routeAccountId =
        typeof routeProductEntity.account_id === "string"
          ? routeProductEntity.account_id
          : undefined;

      const restaurant =
        (productConfigId
          ? await RestaurantModel.findOne({
              "paymentConnection.productConfigId": productConfigId,
            })
          : null) ??
        (routeAccountId
          ? await RestaurantModel.findOne({
              "paymentConnection.routeAccountId": routeAccountId,
            })
          : null);

      if (restaurant) {
        syncRestaurantPaymentConnectionFromRouteProduct(
          restaurant,
          routeProductEntity,
          event,
        );
        await restaurant.save();
      }
    }

    await markWebhookEventProcessed(eventId);
    return { duplicate: false };
  } catch (error) {
    await markWebhookEventFailed(eventId, error);
    throw error;
  }
};

/**
 * Release transfer holds for a completed order.
 * When an order is placed with on_hold: true transfers, this function
 * patches each transfer to on_hold: false after order completion,
 * allowing Razorpay to settle funds to the linked account.
 */
export const releaseTransferHoldForOrderService = async (orderId: string) => {
  if (!razorpay) {
    return;
  }

  const attempts = await PaymentAttemptModel.find({
    orderId: new Types.ObjectId(orderId),
    status: PaymentStatus.CAPTURED,
    providerOrderId: { $exists: true, $ne: null },
  }).lean();

  for (const attempt of attempts) {
    if (!attempt.providerOrderId) {
      continue;
    }

    try {
      const orderWithTransfers = await (razorpay as any).orders.fetchTransferOrder(
        attempt.providerOrderId,
      );

      const transfers =
        orderWithTransfers?.transfers?.items ?? orderWithTransfers?.transfers ?? [];

      for (const transfer of transfers) {
        if (transfer.on_hold && transfer.id) {
          try {
            await (razorpay as any).transfers.edit(transfer.id, {
              on_hold: false,
            });
          } catch (editError) {
            console.error(
              `Failed to release hold on transfer ${transfer.id} for order ${orderId}:`,
              editError,
            );
          }
        }
      }
    } catch (fetchError) {
      console.error(
        `Failed to fetch transfers for provider order ${attempt.providerOrderId}:`,
        fetchError,
      );
    }
  }
};

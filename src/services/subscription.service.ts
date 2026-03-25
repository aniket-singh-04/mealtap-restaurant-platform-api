import Razorpay from "razorpay";
import crypto, { randomUUID } from "crypto";
import { Types } from "mongoose";
import { ENV } from "../config/env";
import { RestaurantSubscriptionModel } from "../model/restaurantSubscription.model";
import { SubscriptionPlanModel } from "../model/subscriptionPlan.model";
import { WebhookEventModel } from "../model/webhookEvent.model";
import { AppError } from "../utils/AppError";
import {
  verifyRazorpaySubscriptionSignature,
  verifyRazorpayWebhookSignaturePayload,
} from "../utils/razorpay";
import {
  SubscriptionBillingCycle,
  SubscriptionPaymentStatus,
  SubscriptionStatus,
} from "../types/subscriptionTypes";

const razorpay = ENV.RAZORPAY_KEY_ID && ENV.RAZORPAY_SECRET
  ? new Razorpay({
      key_id: ENV.RAZORPAY_KEY_ID,
      key_secret: ENV.RAZORPAY_SECRET,
    })
  : null;

const DEFAULT_PLANS = [
  {
    code: "starter-monthly",
    planGroup: "starter",
    name: "Starter",
    description: "Good for single-outlet restaurants launching online ordering.",
    billingCycle: SubscriptionBillingCycle.MONTHLY,
    amountMinor: 199900,
    currency: "INR",
    features: ["QR ordering", "Online advance payments", "Order management"],
    sortOrder: 1,
  },
  {
    code: "starter-yearly",
    planGroup: "starter",
    name: "Starter",
    description: "Good for single-outlet restaurants launching online ordering.",
    billingCycle: SubscriptionBillingCycle.YEARLY,
    amountMinor: 1999000,
    currency: "INR",
    features: ["QR ordering", "Online advance payments", "Order management"],
    sortOrder: 2,
  },
  {
    code: "growth-monthly",
    planGroup: "growth",
    name: "Growth",
    description: "Best for growing brands that need subscriptions, refunds, and analytics.",
    billingCycle: SubscriptionBillingCycle.MONTHLY,
    amountMinor: 399900,
    currency: "INR",
    features: ["Everything in Starter", "Subscription billing", "Priority support"],
    sortOrder: 3,
  },
  {
    code: "growth-yearly",
    planGroup: "growth",
    name: "Growth",
    description: "Best for growing brands that need subscriptions, refunds, and analytics.",
    billingCycle: SubscriptionBillingCycle.YEARLY,
    amountMinor: 3999000,
    currency: "INR",
    features: ["Everything in Starter", "Subscription billing", "Priority support"],
    sortOrder: 4,
  },
];

const periodToMs = {
  [SubscriptionBillingCycle.MONTHLY]: 30 * 24 * 60 * 60 * 1000,
  [SubscriptionBillingCycle.YEARLY]: 365 * 24 * 60 * 60 * 1000,
};

const serializePlan = (plan: any) => ({
  ...plan,
  id: plan._id?.toString?.() ?? plan.id,
});

const serializeSubscription = (subscription: any) => ({
  ...subscription,
  id: subscription._id?.toString?.() ?? subscription.id,
  restaurantId: subscription.restaurantId?.toString?.() ?? subscription.restaurantId,
  ownerUserId: subscription.ownerUserId?.toString?.() ?? subscription.ownerUserId,
  planId: subscription.planId?.toString?.() ?? subscription.planId,
});

const assertSubscriptionAccess = (actor: Express.AuthUser | undefined) => {
  if (!actor?._id) {
    throw new AppError("Unauthorized", 401);
  }

  if (!actor.restroId) {
    throw new AppError("Restaurant context is required for subscription access", 403);
  }

  return {
    ownerUserId: actor._id,
    restaurantId: actor.restroId,
  };
};

const buildWebhookKey = (rawBody: string) =>
  crypto.createHash("sha256").update(rawBody).digest("hex");

const recordWebhook = async (eventId: string, event: string, entityId: string | undefined, rawBody: string) => {
  try {
    await WebhookEventModel.create({
      provider: "RAZORPAY_SUBSCRIPTION",
      eventId,
      event,
      entityId,
      payloadHash: buildWebhookKey(rawBody),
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

const ensureProviderPlanId = async (plan: any) => {
  if (plan.razorpayPlanId) {
    return plan.razorpayPlanId;
  }

  if (!razorpay) {
    plan.razorpayPlanId = `sim_plan_${plan.code}`;
    await plan.save();
    return plan.razorpayPlanId;
  }

  const providerPlan = await (razorpay as any).plans.create({
    period: plan.billingCycle === SubscriptionBillingCycle.MONTHLY ? "monthly" : "yearly",
    interval: 1,
    item: {
      name: `${plan.name} ${plan.billingCycle}`,
      amount: plan.amountMinor,
      currency: plan.currency,
      description: plan.description,
    },
  });

  plan.razorpayPlanId = providerPlan.id;
  await plan.save();
  return plan.razorpayPlanId;
};

export const ensureSubscriptionPlansSeededService = async () => {
  await Promise.all(
    DEFAULT_PLANS.map((plan) =>
      SubscriptionPlanModel.updateOne({ code: plan.code }, { $set: plan }, { upsert: true }),
    ),
  );

  return SubscriptionPlanModel.find({ isActive: true }).sort({ sortOrder: 1 }).lean();
};

export const listSubscriptionPlansService = async () => {
  const plans = await ensureSubscriptionPlansSeededService();
  return plans.map(serializePlan);
};

export const initiateRestaurantSubscriptionService = async (
  actor: Express.AuthUser | undefined,
  planId: string,
) => {
  const scope = assertSubscriptionAccess(actor);
  await ensureSubscriptionPlansSeededService();

  const plan = await SubscriptionPlanModel.findById(planId);
  if (!plan || !plan.isActive) {
    throw new AppError("Subscription plan not found", 404);
  }

  const activeSubscription = await RestaurantSubscriptionModel.findOne({
    restaurantId: scope.restaurantId,
    status: SubscriptionStatus.ACTIVE,
    expiryDate: { $gt: new Date() },
  });

  if (activeSubscription) {
    throw new AppError("An active subscription already exists for this restaurant", 409);
  }

  const providerPlanId = await ensureProviderPlanId(plan);
  const providerSubscription = razorpay
    ? await (razorpay as any).subscriptions.create({
        plan_id: providerPlanId,
        total_count: plan.billingCycle === SubscriptionBillingCycle.MONTHLY ? 120 : 10,
        customer_notify: 1,
        notes: {
          restaurantId: scope.restaurantId.toString(),
          ownerUserId: scope.ownerUserId.toString(),
          planCode: plan.code,
        },
      })
    : { id: `sim_sub_${randomUUID()}` };

  const subscription = await RestaurantSubscriptionModel.create({
    restaurantId: scope.restaurantId,
    ownerUserId: scope.ownerUserId,
    planId: plan._id,
    subscriptionId: providerSubscription.id,
    status: SubscriptionStatus.PENDING,
    paymentStatus: SubscriptionPaymentStatus.PENDING,
    providerPayload: providerSubscription,
    planSnapshot: {
      code: plan.code,
      planGroup: plan.planGroup,
      name: plan.name,
      billingCycle: plan.billingCycle,
      amountMinor: plan.amountMinor,
      currency: plan.currency,
      description: plan.description,
    },
  });

  return {
    subscription: serializeSubscription(subscription),
    checkout: {
      keyId: ENV.RAZORPAY_KEY_ID,
      subscriptionId: providerSubscription.id,
      name: plan.name,
      description: plan.description,
    },
  };
};

export const verifyRestaurantSubscriptionService = async (input: {
  actor: Express.AuthUser | undefined;
  recordId: string;
  subscriptionId: string;
  paymentId: string;
  signature: string;
}) => {
  const scope = assertSubscriptionAccess(input.actor);
  const subscription = await RestaurantSubscriptionModel.findById(input.recordId);

  if (!subscription || subscription.restaurantId.toString() !== scope.restaurantId.toString()) {
    throw new AppError("Subscription not found", 404);
  }

  const isValidSignature = verifyRazorpaySubscriptionSignature({
    subscriptionId: input.subscriptionId,
    paymentId: input.paymentId,
    signature: input.signature,
  });

  if (!isValidSignature) {
    throw new AppError("Invalid subscription signature", 401);
  }

  const cycleMs = periodToMs[subscription.planSnapshot.billingCycle];
  const startDate = new Date();
  const expiryDate = new Date(startDate.getTime() + cycleMs);

  subscription.subscriptionId = input.subscriptionId;
  subscription.razorpayPaymentId = input.paymentId;
  subscription.razorpaySignature = input.signature;
  subscription.status = SubscriptionStatus.ACTIVE;
  subscription.paymentStatus = SubscriptionPaymentStatus.CAPTURED;
  subscription.startDate = startDate;
  subscription.expiryDate = expiryDate;
  subscription.currentPeriodStart = startDate;
  subscription.currentPeriodEnd = expiryDate;
  subscription.activatedAt = new Date();
  await subscription.save();

  return serializeSubscription(subscription);
};

export const getCurrentRestaurantSubscriptionService = async (actor: Express.AuthUser | undefined) => {
  const scope = assertSubscriptionAccess(actor);
  const subscription = await RestaurantSubscriptionModel.findOne({
    restaurantId: scope.restaurantId,
  })
    .sort({ createdAt: -1 })
    .lean();

  return subscription ? serializeSubscription(subscription) : null;
};

export const listRestaurantSubscriptionHistoryService = async (actor: Express.AuthUser | undefined) => {
  const scope = assertSubscriptionAccess(actor);
  const subscriptions = await RestaurantSubscriptionModel.find({
    restaurantId: scope.restaurantId,
  })
    .sort({ createdAt: -1 })
    .lean();

  return subscriptions.map(serializeSubscription);
};

export const handleSubscriptionWebhookService = async (input: {
  rawBody: string;
  signature?: string;
  eventId?: string;
  payload: any;
}) => {
  if (ENV.RAZORPAY_WEBHOOK_SECRET && !input.signature) {
    throw new AppError("Missing Razorpay signature", 401);
  }

  if (
    input.signature &&
    !verifyRazorpayWebhookSignaturePayload({
      rawBody: input.rawBody,
      signature: input.signature,
    })
  ) {
    throw new AppError("Invalid Razorpay signature", 401);
  }

  const event = input.payload?.event;
  const subscriptionEntity = input.payload?.payload?.subscription?.entity;
  const paymentEntity = input.payload?.payload?.payment?.entity;
  const subscriptionId = subscriptionEntity?.id ?? paymentEntity?.subscription_id;
  const eventId = input.eventId ?? `${event}:${subscriptionId ?? buildWebhookKey(input.rawBody)}`;
  const shouldProcess = await recordWebhook(eventId, event, subscriptionId, input.rawBody);

  if (!shouldProcess || !subscriptionId) {
    return { duplicate: !shouldProcess };
  }

  const subscription = await RestaurantSubscriptionModel.findOne({ subscriptionId });
  if (!subscription) {
    return { duplicate: false };
  }

  if (event === "subscription.activated" || event === "subscription.charged" || event === "subscription.authenticated") {
    const cycleMs = periodToMs[subscription.planSnapshot.billingCycle];
    const startDate = new Date();
    subscription.status = SubscriptionStatus.ACTIVE;
    subscription.paymentStatus = SubscriptionPaymentStatus.CAPTURED;
    subscription.startDate = subscription.startDate ?? startDate;
    subscription.currentPeriodStart = startDate;
    subscription.currentPeriodEnd = new Date(startDate.getTime() + cycleMs);
    subscription.expiryDate = subscription.currentPeriodEnd;
    subscription.activatedAt = subscription.activatedAt ?? new Date();
  }

  if (event === "subscription.cancelled") {
    subscription.status = SubscriptionStatus.CANCELLED;
    subscription.cancelledAt = new Date();
  }

  if (event === "subscription.completed") {
    subscription.status = SubscriptionStatus.EXPIRED;
  }

  if (event === "payment.failed") {
    subscription.paymentStatus = SubscriptionPaymentStatus.FAILED;
    if (subscription.status === SubscriptionStatus.PENDING) {
      subscription.status = SubscriptionStatus.FAILED;
    }
  }

  subscription.providerPayload = {
    ...(subscription.providerPayload ?? {}),
    webhook: input.payload,
  };
  await subscription.save();

  return { duplicate: false };
};

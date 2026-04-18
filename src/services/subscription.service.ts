import Razorpay from "razorpay";
import crypto, { randomUUID } from "crypto";
import mongoose, { Types } from "mongoose";
import { ENV } from "../config/env";
import { RestaurantModel } from "../model/restaurant.model";
import { RestaurantSubscriptionModel } from "../model/restaurantSubscription.model";
import { SubscriptionPlanModel } from "../model/subscriptionPlan.model";
import { UserModel } from "../model/user.model";
import { WebhookEventModel } from "../model/webhookEvent.model";
import { AppError } from "../utils/AppError";
import {
  verifyRazorpaySubscriptionSignature,
  verifyRazorpayWebhookSignaturePayload,
} from "../utils/razorpay";
import {
  SubscriptionAccessStatus,
  SubscriptionBillingCycle,
  SubscriptionKind,
  SubscriptionPaymentStatus,
  SubscriptionStatus,
} from "../types/subscriptionTypes";
import {
  buildActionEmailTemplate,
  getEmailAppUrl,
  getEmailBrandName,
} from "../utils/emailTemplate";
import { sendMail } from "./mail.service";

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

const GRACE_MS = ENV.SUBSCRIPTION_GRACE_DAYS * 24 * 60 * 60 * 1000;
const TRIAL_MS = ENV.SUBSCRIPTION_TRIAL_DAYS * 24 * 60 * 60 * 1000;
const REMINDER_MS = ENV.SUBSCRIPTION_REMINDER_HOURS * 60 * 60 * 1000;

const serializePlan = (plan: any) => ({
  ...plan,
  id: plan._id?.toString?.() ?? plan.id,
});

const getEffectiveExpiryDate = (subscription: any) =>
  subscription.expiryDate ??
  subscription.trialEndsAt ??
  subscription.currentPeriodEnd ??
  subscription.startDate ??
  null;

const getActiveAdminOverride = (subscription: any, now = new Date()) => {
  const override = subscription?.adminOverride;
  if (!override || override.mode === "NONE") {
    return null;
  }

  if (
    override.effectiveUntil &&
    new Date(override.effectiveUntil).getTime() <= now.getTime()
  ) {
    return null;
  }

  return override;
};

export const computeSubscriptionAccessStatus = (subscription: any, now = new Date()) => {
  if (!subscription) {
    return SubscriptionAccessStatus.BLOCKED;
  }

  const override = getActiveAdminOverride(subscription, now);
  if (override?.mode === "FORCED_BLOCKED") {
    return SubscriptionAccessStatus.BLOCKED;
  }

  if (override?.mode === "FORCED_ACTIVE") {
    return override.effectiveUntil ? SubscriptionAccessStatus.GRACE : SubscriptionAccessStatus.ACTIVE;
  }

  if (subscription.status === SubscriptionStatus.PENDING) {
    return SubscriptionAccessStatus.PENDING;
  }

  const expiryDate = getEffectiveExpiryDate(subscription);
  if (expiryDate && new Date(expiryDate).getTime() > now.getTime()) {
    return SubscriptionAccessStatus.ACTIVE;
  }

  if (
    subscription.graceEndsAt &&
    new Date(subscription.graceEndsAt).getTime() > now.getTime()
  ) {
    return SubscriptionAccessStatus.GRACE;
  }

  return SubscriptionAccessStatus.BLOCKED;
};

const syncSubscriptionState = (subscription: any, now = new Date()) => {
  const expiryDate = getEffectiveExpiryDate(subscription);
  const expiryTime = expiryDate ? new Date(expiryDate).getTime() : null;

  if (expiryTime && expiryTime <= now.getTime() && !subscription.graceStartsAt) {
    subscription.graceStartsAt = new Date(expiryTime);
    subscription.graceEndsAt = new Date(expiryTime + GRACE_MS);
  }

  if (
    expiryTime &&
    expiryTime <= now.getTime() &&
    subscription.status === SubscriptionStatus.ACTIVE
  ) {
    subscription.status = SubscriptionStatus.EXPIRED;
  }

  subscription.accessStatus = computeSubscriptionAccessStatus(subscription, now);
  return subscription;
};

const serializeSubscription = (subscription: any) => ({
  ...subscription,
  id: subscription._id?.toString?.() ?? subscription.id,
  restaurantId: subscription.restaurantId?.toString?.() ?? subscription.restaurantId,
  ownerUserId: subscription.ownerUserId?.toString?.() ?? subscription.ownerUserId,
  planId: subscription.planId?.toString?.() ?? subscription.planId,
  accessStatus: computeSubscriptionAccessStatus(subscription),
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

type WebhookProcessingStatus = "PROCESSING" | "PROCESSED" | "FAILED";

const normalizeWebhookError = (error: unknown) =>
  error instanceof Error ? error.message.slice(0, 1000) : "Webhook processing failed";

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

const toProviderDate = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value > 0
    ? new Date(value * 1000)
    : undefined;

const resolveProviderBillingPeriod = (
  billingCycle: SubscriptionBillingCycle,
  providerSubscription?: any,
) => {
  const startDate =
    toProviderDate(providerSubscription?.current_start) ??
    toProviderDate(providerSubscription?.start_at) ??
    new Date();
  const providerPeriodEnd = toProviderDate(providerSubscription?.current_end);
  const expiryDate =
    providerPeriodEnd && providerPeriodEnd.getTime() > startDate.getTime()
      ? providerPeriodEnd
      : new Date(startDate.getTime() + periodToMs[billingCycle]);

  return { startDate, expiryDate };
};

const fetchProviderSubscription = async (subscriptionId: string) => {
  if (!razorpay) {
    return null;
  }

  try {
    return await (razorpay as any).subscriptions.fetch(subscriptionId);
  } catch (error) {
    throw mapProviderError(error, "Unable to verify subscription with payment provider");
  }
};

const ensureNoAccessibleSubscription = async (restaurantId: Types.ObjectId) => {
  const currentSubscription = await RestaurantSubscriptionModel.findOne({
    restaurantId,
  }).sort({ createdAt: -1 });

  if (!currentSubscription) {
    return;
  }

  syncSubscriptionState(currentSubscription);

  if (
    [SubscriptionAccessStatus.ACTIVE, SubscriptionAccessStatus.GRACE].includes(
      currentSubscription.accessStatus ?? SubscriptionAccessStatus.BLOCKED,
    )
  ) {
    throw new AppError(
      "A trial or paid subscription is already active for this restaurant",
      409,
    );
  }

  if (currentSubscription.isModified()) {
    await currentSubscription.save();
  }
};

const buildTrialSnapshot = () => ({
  code: "trial-7-day",
  planGroup: "trial",
  name: "Free Trial",
  billingCycle: SubscriptionBillingCycle.MONTHLY,
  amountMinor: 0,
  currency: "INR",
  description: "Trial access to finish setup and launch your restaurant.",
});

const sendRenewalReminder = async (subscription: any) => {
  const brandName = getEmailBrandName();
  const owner = await UserModel.findById(subscription.ownerUserId).lean();
  if (!owner?.email) {
    return false;
  }

  const expiryDate = getEffectiveExpiryDate(subscription);
  if (!expiryDate) {
    return false;
  }

  const formattedExpiryDate = new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(expiryDate));
  const subscriptionUrl = getEmailAppUrl("/subscriptions");

  await sendMail({
    to: owner.email,
    subject: `Subscription renewal reminder - ${brandName}`,
    text: [
      `${brandName} subscription reminder`,
      "",
      `Your restaurant subscription is scheduled to expire on ${formattedExpiryDate}.`,
      "",
      "Renew now to keep orders, payments, and day-to-day restaurant operations running without interruption.",
      "",
      `Manage your subscription: ${subscriptionUrl}`,
      "",
      "If you have already renewed, no further action is required.",
      "",
      getEmailAppUrl(),
    ].join("\n"),
    html: buildActionEmailTemplate({
      preheader: `Your restaurant subscription expires on ${formattedExpiryDate}.`,
      eyebrow: "Billing reminder",
      title: "Renew your subscription soon",
      intro: "Your restaurant subscription is nearing the end of its current billing period.",
      body: [
        "Renew now to keep orders, payments, and day-to-day restaurant operations running without interruption.",
      ],
      details: [
        { label: "Expires on", value: formattedExpiryDate },
        { label: "Opens", value: "Subscriptions" },
      ],
      action: {
        label: "Manage subscription",
        href: subscriptionUrl,
      },
      note: "If you have already renewed, no further action is required.",
    }),
  });

  return true;
};

const recordWebhook = async (eventId: string, event: string, entityId: string | undefined, rawBody: string) => {
  const now = new Date();
  const payloadHash = buildWebhookKey(rawBody);

  try {
    await WebhookEventModel.create({
      provider: "RAZORPAY_SUBSCRIPTION",
      eventId,
      event,
      entityId,
      payloadHash,
      status: "PROCESSING",
      processingStartedAt: now,
    });
    return true;
  } catch (error) {
    const duplicateError = error as { code?: number };
    if (duplicateError.code === 11000) {
      const existing = await WebhookEventModel.findOne({ eventId });
      const status = (existing as any)?.status as WebhookProcessingStatus | undefined;

      if (existing && status === "FAILED") {
        const retry = await WebhookEventModel.updateOne(
          { _id: existing._id, status: "FAILED" },
          {
            $set: {
              provider: "RAZORPAY_SUBSCRIPTION",
              event,
              entityId,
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

const markWebhookProcessed = async (eventId: string) => {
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

const markWebhookFailed = async (eventId: string, error: unknown) => {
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

export const startRestaurantTrialSubscriptionService = async (
  actor: Express.AuthUser | undefined,
) => {
  const scope = assertSubscriptionAccess(actor);

  const existingTrial = await RestaurantSubscriptionModel.findOne({
    restaurantId: scope.restaurantId,
    kind: SubscriptionKind.TRIAL,
  }).lean();

  if (existingTrial) {
    throw new AppError("The free trial has already been used for this restaurant", 409);
  }

  await ensureNoAccessibleSubscription(scope.restaurantId);

  const startDate = new Date();
  const expiryDate = new Date(startDate.getTime() + TRIAL_MS);

  const subscription = await RestaurantSubscriptionModel.create({
    restaurantId: scope.restaurantId,
    ownerUserId: scope.ownerUserId,
    planId: new Types.ObjectId(),
    kind: SubscriptionKind.TRIAL,
    status: SubscriptionStatus.ACTIVE,
    paymentStatus: SubscriptionPaymentStatus.PENDING,
    startDate,
    expiryDate,
    currentPeriodStart: startDate,
    currentPeriodEnd: expiryDate,
    trialStartsAt: startDate,
    trialEndsAt: expiryDate,
    activatedAt: startDate,
    accessStatus: SubscriptionAccessStatus.ACTIVE,
    providerPayload: {
      simulated: true,
      trial: true,
    },
    planSnapshot: buildTrialSnapshot(),
  });

  return serializeSubscription(subscription);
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

  await ensureNoAccessibleSubscription(scope.restaurantId);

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

  const session = await mongoose.startSession();
  let subscription: any = null;

  await session.withTransaction(async () => {
    const createdRecords = await RestaurantSubscriptionModel.create(
      [
        {
          restaurantId: scope.restaurantId,
          ownerUserId: scope.ownerUserId,
          planId: plan._id,
          kind: SubscriptionKind.PAID,
          subscriptionId: providerSubscription.id,
          status: SubscriptionStatus.PENDING,
          paymentStatus: SubscriptionPaymentStatus.PENDING,
          accessStatus: SubscriptionAccessStatus.PENDING,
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
        },
      ],
      { session },
    );

    subscription = createdRecords[0];
  });

  session.endSession();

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

  if (
    !Types.ObjectId.isValid(input.recordId) ||
    !input.subscriptionId ||
    !input.paymentId ||
    !input.signature
  ) {
    throw new AppError("Subscription verification details are required", 400);
  }

  const subscription = await RestaurantSubscriptionModel.findById(input.recordId);

  if (!subscription || subscription.restaurantId.toString() !== scope.restaurantId.toString()) {
    throw new AppError("Subscription not found", 404);
  }

  if (!subscription.subscriptionId) {
    throw new AppError("Subscription checkout is missing provider details. Please start a new checkout.", 409);
  }

  if (subscription.subscriptionId !== input.subscriptionId) {
    throw new AppError("Subscription verification does not match this checkout", 409);
  }

  if (subscription.razorpayPaymentId && subscription.razorpayPaymentId !== input.paymentId) {
    throw new AppError("This subscription was verified with another payment", 409);
  }

  const isValidSignature = verifyRazorpaySubscriptionSignature({
    subscriptionId: input.subscriptionId,
    paymentId: input.paymentId,
    signature: input.signature,
  });

  if (!isValidSignature) {
    throw new AppError("Invalid subscription signature", 401);
  }

  if (
    subscription.paymentStatus === SubscriptionPaymentStatus.CAPTURED ||
    subscription.status === SubscriptionStatus.ACTIVE
  ) {
    if (subscription.razorpayPaymentId === input.paymentId) {
      return serializeSubscription(subscription);
    }

    throw new AppError("This subscription has already been verified", 409);
  }

  if (
    subscription.status !== SubscriptionStatus.PENDING &&
    subscription.status !== SubscriptionStatus.FAILED
  ) {
    throw new AppError("This subscription cannot be verified in its current state", 409);
  }

  const providerSubscription = await fetchProviderSubscription(input.subscriptionId);
  if (providerSubscription?.id && providerSubscription.id !== input.subscriptionId) {
    throw new AppError("Subscription provider details do not match this checkout", 409);
  }

  const { startDate, expiryDate } = resolveProviderBillingPeriod(
    subscription.planSnapshot.billingCycle,
    providerSubscription,
  );

  subscription.kind = SubscriptionKind.PAID;
  subscription.razorpayPaymentId = input.paymentId;
  subscription.razorpaySignature = input.signature;
  subscription.status = SubscriptionStatus.ACTIVE;
  subscription.paymentStatus = SubscriptionPaymentStatus.CAPTURED;
  subscription.startDate = startDate;
  subscription.expiryDate = expiryDate;
  subscription.currentPeriodStart = startDate;
  subscription.currentPeriodEnd = expiryDate;
  subscription.activatedAt = new Date();
  subscription.graceStartsAt = undefined;
  subscription.graceEndsAt = undefined;
  subscription.accessStatus = SubscriptionAccessStatus.ACTIVE;
  if (providerSubscription) {
    subscription.providerPayload = {
      ...(subscription.providerPayload ?? {}),
      verification: providerSubscription,
    };
  }
  await subscription.save();

  return serializeSubscription(subscription);
};

export const getCurrentRestaurantSubscriptionService = async (actor: Express.AuthUser | undefined) => {
  const scope = assertSubscriptionAccess(actor);
  return getRestaurantSubscriptionAccessSnapshotService(scope.restaurantId);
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

export const getRestaurantSubscriptionAccessSnapshotService = async (
  restaurantId: string | Types.ObjectId,
) => {
  const normalizedRestaurantId =
    typeof restaurantId === "string" ? new Types.ObjectId(restaurantId) : restaurantId;

  const subscription = await RestaurantSubscriptionModel.findOne({
    restaurantId: normalizedRestaurantId,
  }).sort({ createdAt: -1 });

  if (!subscription) {
    return null;
  }

  syncSubscriptionState(subscription);
  if (subscription.isModified()) {
    await subscription.save();
  }

  return serializeSubscription(subscription);
};

export const assertRestaurantOperationalSubscriptionAccessService = async (
  restaurantId: string | Types.ObjectId,
) => {
  const subscription = await getRestaurantSubscriptionAccessSnapshotService(restaurantId);

  if (!subscription) {
    throw new AppError(
      "This restaurant does not have an active trial or paid subscription yet",
      403,
    );
  }

  if (
    ![SubscriptionAccessStatus.ACTIVE, SubscriptionAccessStatus.GRACE].includes(
      subscription.accessStatus,
    )
  ) {
    throw new AppError(
      "This restaurant subscription has expired. Renew it to continue restaurant operations.",
      403,
      {
        accessStatus: subscription.accessStatus,
      },
    );
  }

  return subscription;
};

export const getRestaurantBillingStatusService = async (
  restaurantId: string | Types.ObjectId,
) => {
  const restaurant = await RestaurantModel.findById(restaurantId).lean();
  if (!restaurant) {
    throw new AppError("Restaurant not found", 404);
  }

  const subscription = await getRestaurantSubscriptionAccessSnapshotService(restaurant._id);

  return {
    restaurantId: restaurant._id.toString(),
    subscription,
    paymentConnection: restaurant.paymentConnection ?? {
      provider: "RAZORPAY_ROUTE",
      status: "NOT_CONNECTED",
      chargesEnabled: false,
      payoutsEnabled: false,
    },
  };
};

export const handleSubscriptionWebhookService = async (input: {
  rawBody: string;
  signature?: string;
  eventId?: string;
  payload: any;
}) => {
  if (!input.signature) {
    throw new AppError("Missing Razorpay signature", 401);
  }

  if (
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

  if (!shouldProcess) {
    return { duplicate: true };
  }

  try {
    if (!subscriptionId) {
      await markWebhookProcessed(eventId);
      return { duplicate: false };
    }

    const subscription = await RestaurantSubscriptionModel.findOne({ subscriptionId });
    if (!subscription) {
      await markWebhookProcessed(eventId);
      return { duplicate: false };
    }

    if (event === "subscription.activated" || event === "subscription.charged" || event === "subscription.authenticated") {
      const { startDate, expiryDate } = resolveProviderBillingPeriod(
        subscription.planSnapshot.billingCycle,
        subscriptionEntity,
      );
      subscription.kind = SubscriptionKind.PAID;
      subscription.status = SubscriptionStatus.ACTIVE;
      subscription.paymentStatus = SubscriptionPaymentStatus.CAPTURED;
      subscription.startDate = subscription.startDate ?? startDate;
      subscription.currentPeriodStart = startDate;
      subscription.currentPeriodEnd = expiryDate;
      subscription.expiryDate = subscription.currentPeriodEnd;
      subscription.activatedAt = subscription.activatedAt ?? new Date();
      subscription.graceStartsAt = undefined;
      subscription.graceEndsAt = undefined;
      subscription.accessStatus = SubscriptionAccessStatus.ACTIVE;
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

    syncSubscriptionState(subscription);

    subscription.providerPayload = {
      ...(subscription.providerPayload ?? {}),
      webhook: input.payload,
    };
    await subscription.save();
    await markWebhookProcessed(eventId);

    return { duplicate: false };
  } catch (error) {
    await markWebhookFailed(eventId, error);
    throw error;
  }
};

export const processSubscriptionLifecycleJobsService = async () => {
  const now = new Date();
  const subscriptions = await RestaurantSubscriptionModel.find({
    status: {
      $in: [SubscriptionStatus.ACTIVE, SubscriptionStatus.EXPIRED, SubscriptionStatus.PENDING],
    },
  }).limit(100);

  let updated = 0;
  let reminded = 0;

  for (const subscription of subscriptions) {
    const expiryDate = getEffectiveExpiryDate(subscription);
    if (
      expiryDate &&
      new Date(expiryDate).getTime() > now.getTime() &&
      new Date(expiryDate).getTime() - now.getTime() <= REMINDER_MS &&
      !subscription.lastReminderSentAt
    ) {
      const reminderSent = await sendRenewalReminder(subscription).catch(() => false);
      if (reminderSent) {
        subscription.lastReminderSentAt = now;
        subscription.lastReminderType = "EXPIRY_REMINDER";
        reminded += 1;
      }
    }

    syncSubscriptionState(subscription, now);
    if (subscription.isModified()) {
      await subscription.save();
      updated += 1;
    }
  }

  return {
    checked: subscriptions.length,
    updated,
    reminded,
  };
};

import Razorpay from "razorpay";
import crypto from "crypto";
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
const ACTIVE_PAID_PLAN_CHANGE_SCHEDULE = "cycle_end";

type SubscriptionInitiateAction =
  | "CHECKOUT_REQUIRED"
  | "UPDATED_IN_PLACE"
  | "UNCHANGED";

type PlanSnapshot = {
  code: string;
  planGroup: string;
  name: string;
  billingCycle: SubscriptionBillingCycle;
  amountMinor: number;
  currency: string;
  description?: string;
};

type ScheduledPlanChange = {
  planId?: string;
  providerPlanId?: string;
  planSnapshot?: PlanSnapshot;
  scheduleChangeAt?: "now" | "cycle_end";
  effectiveAt?: Date | string | null;
  requestedAt?: Date | string;
  status?: string;
  providerSubscription?: Record<string, unknown>;
};

const buildPlanSnapshot = (plan: any): PlanSnapshot => ({
  code: plan.code,
  planGroup: plan.planGroup,
  name: plan.name,
  billingCycle: plan.billingCycle,
  amountMinor: plan.amountMinor,
  currency: plan.currency,
  description: plan.description,
});

const toSubscriptionObject = (subscription: any) =>
  typeof subscription?.toObject === "function" ? subscription.toObject() : subscription;

const getProviderPayloadObject = (providerPayload: unknown) =>
  providerPayload &&
  typeof providerPayload === "object" &&
  !Array.isArray(providerPayload)
    ? { ...(providerPayload as Record<string, unknown>) }
    : {};

const getScheduledPlanChange = (subscription: any): ScheduledPlanChange | null => {
  const providerPayload = getProviderPayloadObject(subscription?.providerPayload);
  const scheduledUpdate = providerPayload.scheduledUpdate;

  if (
    !scheduledUpdate ||
    typeof scheduledUpdate !== "object" ||
    Array.isArray(scheduledUpdate)
  ) {
    return null;
  }

  const scheduled = scheduledUpdate as ScheduledPlanChange;
  if (!scheduled.planSnapshot || typeof scheduled.planSnapshot !== "object") {
    return null;
  }

  return scheduled;
};

const serializeScheduledPlanChange = (subscription: any) => {
  const scheduled = getScheduledPlanChange(subscription);
  if (!scheduled?.planSnapshot) {
    return null;
  }

  return {
    planId: scheduled.planId ?? null,
    providerPlanId: scheduled.providerPlanId ?? null,
    planSnapshot: scheduled.planSnapshot,
    scheduleChangeAt: scheduled.scheduleChangeAt ?? ACTIVE_PAID_PLAN_CHANGE_SCHEDULE,
    effectiveAt: scheduled.effectiveAt ?? null,
    requestedAt: scheduled.requestedAt ?? null,
    status: scheduled.status ?? "SCHEDULED",
  };
};

const isSamePlanSnapshot = (snapshot: PlanSnapshot | undefined, plan: any) =>
  Boolean(
    snapshot &&
      snapshot.code === plan.code &&
      snapshot.billingCycle === plan.billingCycle,
  );

const serializePlan = (plan: any) => ({
  ...plan,
  id: plan._id?.toString?.() ?? plan.id,
});

const getEffectiveExpiryDate = (subscription: any) =>
  subscription.expiryDate ??
  subscription.currentPeriodEnd ??
  subscription.trialEndsAt ??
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

  if (
    subscription.status === SubscriptionStatus.CANCELLED ||
    subscription.status === SubscriptionStatus.FAILED
  ) {
    return SubscriptionAccessStatus.BLOCKED;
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

  if (
    expiryTime &&
    expiryTime <= now.getTime() &&
    !subscription.graceStartsAt &&
    subscription.status !== SubscriptionStatus.CANCELLED &&
    subscription.status !== SubscriptionStatus.FAILED
  ) {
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

const serializeSubscription = (subscription: any) => {
  const rawSubscription = toSubscriptionObject(subscription);

  return {
    ...rawSubscription,
    id: rawSubscription._id?.toString?.() ?? rawSubscription.id,
    restaurantId:
      rawSubscription.restaurantId?.toString?.() ?? rawSubscription.restaurantId,
    ownerUserId:
      rawSubscription.ownerUserId?.toString?.() ?? rawSubscription.ownerUserId,
    planId: rawSubscription.planId?.toString?.() ?? rawSubscription.planId,
    accessStatus: computeSubscriptionAccessStatus(rawSubscription),
    scheduledChange: serializeScheduledPlanChange(rawSubscription),
  };
};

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

const requireRazorpaySubscriptionProvider = () => {
  if (!razorpay || !ENV.RAZORPAY_KEY_ID || !ENV.RAZORPAY_SECRET) {
    throw new AppError(
      "Razorpay subscription billing is not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET before accepting paid subscriptions.",
      503,
    );
  }

  return razorpay as any;
};

/**
 * Only blocks if the most recent subscription is strictly ACTIVE.
 * GRACE / EXPIRED / BLOCKED are allowed — the restaurant can renew or purchase.
 * Used by trial-start to prevent a second trial while one is live.
 */
const ensureNoStrictlyActiveSubscription = async (restaurantId: Types.ObjectId) => {
  const currentSubscription = await RestaurantSubscriptionModel.findOne({
    restaurantId,
  }).sort({ createdAt: -1 });

  if (!currentSubscription) {
    return;
  }

  syncSubscriptionState(currentSubscription);

  if (
    currentSubscription.accessStatus === SubscriptionAccessStatus.ACTIVE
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

/**
 * When a restaurant starts a new paid subscription, expire any previous
 * subscriptions that are in GRACE / EXPIRED state so the new one becomes
 * the "current" record. Also cleans up abandoned PENDING checkouts.
 */
const expireSupersededSubscriptions = async (
  restaurantId: Types.ObjectId,
  session?: mongoose.ClientSession,
  options: {
    excludeSubscriptionId?: Types.ObjectId | string;
    includeActive?: boolean;
    includeGrace?: boolean;
  } = {},
) => {
  const now = new Date();
  const includeGrace = options.includeGrace ?? true;
  const excludedId = options.excludeSubscriptionId?.toString();
  const excludeFilter = excludedId ? { _id: { $ne: new Types.ObjectId(excludedId) } } : {};

  // Mark stale PENDING records (abandoned checkouts) as FAILED
  await RestaurantSubscriptionModel.updateMany(
    {
      restaurantId,
      status: SubscriptionStatus.PENDING,
      ...excludeFilter,
    },
    {
      $set: {
        status: SubscriptionStatus.FAILED,
        accessStatus: SubscriptionAccessStatus.BLOCKED,
      },
    },
    session ? { session } : {},
  );

  // Expire any subscription still in GRACE so the new one cleanly supersedes it
  const graceSubscriptions = await RestaurantSubscriptionModel.find({
    restaurantId,
    status: { $in: [SubscriptionStatus.ACTIVE, SubscriptionStatus.EXPIRED] },
    ...excludeFilter,
  }).session(session ?? null);

  for (const sub of graceSubscriptions) {
    syncSubscriptionState(sub, now);
    if (
      options.includeActive ||
      (includeGrace &&
        (sub.accessStatus === SubscriptionAccessStatus.GRACE ||
          sub.accessStatus === SubscriptionAccessStatus.BLOCKED))
    ) {
      sub.status = SubscriptionStatus.EXPIRED;
      sub.accessStatus = SubscriptionAccessStatus.BLOCKED;
      sub.expiryDate = now;
      sub.currentPeriodEnd = now;
      sub.graceStartsAt = now;
      sub.graceEndsAt = now;
      await sub.save(session ? { session } : {});
    } else if (sub.isModified()) {
      await sub.save(session ? { session } : {});
    }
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
  const subscriptionUrl = getEmailAppUrl("/admin/subscriptions");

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

  const provider = requireRazorpaySubscriptionProvider();

  try {
    const providerPlan = await provider.plans.create({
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
  } catch (error) {
    throw mapProviderError(error, "Failed to create subscription plan with payment provider");
  }
};

export const ensureSubscriptionPlansSeededService = async () => {
  await Promise.all(
    DEFAULT_PLANS.map((plan) =>
      SubscriptionPlanModel.updateOne(
        { code: plan.code },
        { $setOnInsert: plan },
        { upsert: true },
      ),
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

  await ensureNoStrictlyActiveSubscription(scope.restaurantId);

  // Seed or find the trial plan so we store a valid planId reference
  const trialSnapshot = buildTrialSnapshot();
  const trialPlan = await SubscriptionPlanModel.findOneAndUpdate(
    { code: trialSnapshot.code },
    {
      $setOnInsert: {
        ...trialSnapshot,
        features: [],
        sortOrder: 0,
        isActive: false, // hidden from pricing UI
      },
    },
    { upsert: true, new: true },
  );

  const startDate = new Date();
  const expiryDate = new Date(startDate.getTime() + TRIAL_MS);

  const subscription = await RestaurantSubscriptionModel.create({
    restaurantId: scope.restaurantId,
    ownerUserId: scope.ownerUserId,
    planId: trialPlan._id,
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
    planSnapshot: trialSnapshot,
  });

  return serializeSubscription(subscription);
};

const findCurrentRestaurantSubscriptionDocument = async (
  restaurantId: Types.ObjectId,
) => {
  const subscription =
    (await RestaurantSubscriptionModel.findOne({
      restaurantId,
      status: SubscriptionStatus.ACTIVE,
    }).sort({ createdAt: -1 })) ??
    (await RestaurantSubscriptionModel.findOne({
      restaurantId,
      status: { $nin: [SubscriptionStatus.FAILED] },
    }).sort({ createdAt: -1 })) ??
    (await RestaurantSubscriptionModel.findOne({
      restaurantId,
    }).sort({ createdAt: -1 }));

  if (!subscription) {
    return null;
  }

  syncSubscriptionState(subscription);
  if (subscription.isModified()) {
    await subscription.save();
  }

  return subscription;
};

const buildInitiateResponse = (input: {
  action: SubscriptionInitiateAction;
  subscription: any;
  checkout?: {
    keyId?: string;
    subscriptionId: string;
    name?: string;
    description?: string;
  };
  message?: string;
}) => ({
  action: input.action,
  message: input.message,
  subscription: serializeSubscription(input.subscription),
  ...(input.checkout ? { checkout: input.checkout } : {}),
});

const getScheduledUpdatePlanSnapshot = (subscription: any) =>
  getScheduledPlanChange(subscription)?.planSnapshot;

const hasScheduledPlanChangeForPlan = (subscription: any, plan: any) =>
  isSamePlanSnapshot(getScheduledUpdatePlanSnapshot(subscription), plan);

const handleActivePaidPlanInitiation = async (input: {
  currentSubscription: any;
  plan: any;
  providerPlanId: string;
}) => {
  const { currentSubscription, plan, providerPlanId } = input;

  if (isSamePlanSnapshot(currentSubscription.planSnapshot, plan)) {
    return buildInitiateResponse({
      action: "UNCHANGED",
      subscription: currentSubscription,
      message: "This plan is already active for this restaurant.",
    });
  }

  if (hasScheduledPlanChangeForPlan(currentSubscription, plan)) {
    return buildInitiateResponse({
      action: "UNCHANGED",
      subscription: currentSubscription,
      message: "This plan change is already scheduled for the next billing cycle.",
    });
  }

  if (!currentSubscription.subscriptionId) {
    throw new AppError(
      "The active paid subscription is missing its Razorpay subscription reference. Please contact support before changing plans.",
      409,
    );
  }

  const provider = requireRazorpaySubscriptionProvider();

  let providerSubscription: Record<string, unknown>;
  try {
    providerSubscription = await provider.subscriptions.update(
      currentSubscription.subscriptionId,
      {
        plan_id: providerPlanId,
        schedule_change_at: ACTIVE_PAID_PLAN_CHANGE_SCHEDULE,
        customer_notify: 1,
      },
    );
  } catch (error) {
    throw mapProviderError(error, "Failed to update subscription plan with payment provider");
  }

  const providerPayload = getProviderPayloadObject(currentSubscription.providerPayload);
  providerPayload.scheduledUpdate = {
    planId: plan._id.toString(),
    providerPlanId,
    planSnapshot: buildPlanSnapshot(plan),
    scheduleChangeAt: ACTIVE_PAID_PLAN_CHANGE_SCHEDULE,
    effectiveAt:
      toProviderDate((providerSubscription as any).change_scheduled_at) ??
      currentSubscription.currentPeriodEnd ??
      null,
    requestedAt: new Date(),
    status: "SCHEDULED",
    providerSubscription,
  } satisfies ScheduledPlanChange;
  currentSubscription.providerPayload = providerPayload;
  await currentSubscription.save();

  return buildInitiateResponse({
    action: "UPDATED_IN_PLACE",
    subscription: currentSubscription,
    message: "Plan change scheduled for the next billing cycle.",
  });
};

export const initiateRestaurantSubscriptionService = async (
  actor: Express.AuthUser | undefined,
  planId: string,
) => {
  if (!Types.ObjectId.isValid(planId)) {
    throw new AppError("Invalid planId", 400);
  }

  const scope = assertSubscriptionAccess(actor);
  await ensureSubscriptionPlansSeededService();

  const plan = await SubscriptionPlanModel.findById(planId);
  if (!plan || !plan.isActive) {
    throw new AppError("Subscription plan not found", 404);
  }

  const currentSubscription = await findCurrentRestaurantSubscriptionDocument(scope.restaurantId);
  const currentAccessStatus = currentSubscription?.accessStatus ?? SubscriptionAccessStatus.BLOCKED;

  const provider = requireRazorpaySubscriptionProvider();
  const providerPlanId = await ensureProviderPlanId(plan);

  if (
    currentSubscription?.kind === SubscriptionKind.PAID &&
    currentAccessStatus === SubscriptionAccessStatus.ACTIVE
  ) {
    return handleActivePaidPlanInitiation({
      currentSubscription,
      plan,
      providerPlanId,
    });
  }

  let providerSubscription: { id: string };
  try {
    providerSubscription = await provider.subscriptions.create({
      plan_id: providerPlanId,
      total_count: plan.billingCycle === SubscriptionBillingCycle.MONTHLY ? 120 : 10,
      customer_notify: 1,
      notes: {
        restaurantId: scope.restaurantId.toString(),
        ownerUserId: scope.ownerUserId.toString(),
        planCode: plan.code,
      },
    });
  } catch (error) {
    throw mapProviderError(error, "Failed to initiate subscription with payment provider");
  }

  const session = await mongoose.startSession();
  let subscription: any = null;

  try {
    await session.withTransaction(async () => {
      // Clear abandoned checkouts; existing access is superseded only after payment succeeds.
      await expireSupersededSubscriptions(scope.restaurantId, session, {
        includeGrace: false,
      });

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
            planSnapshot: buildPlanSnapshot(plan),
          },
        ],
        { session },
      );

      subscription = createdRecords[0];
    });
  } finally {
    await session.endSession();
  }

  return buildInitiateResponse({
    action: "CHECKOUT_REQUIRED",
    subscription,
    checkout: {
      keyId: ENV.RAZORPAY_KEY_ID,
      subscriptionId: providerSubscription.id,
      name: plan.name,
      description: plan.description,
    },
  });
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

    if (!subscription.razorpayPaymentId) {
      subscription.razorpayPaymentId = input.paymentId;
      subscription.razorpaySignature = input.signature;
      await subscription.save();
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
  await expireSupersededSubscriptions(scope.restaurantId, undefined, {
    excludeSubscriptionId: subscription._id,
    includeActive: true,
  });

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

  const subscription = await findCurrentRestaurantSubscriptionDocument(normalizedRestaurantId);

  if (!subscription) {
    return null;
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

const syncProviderBillingFields = (
  subscription: any,
  providerSubscription: any,
) => {
  if (!providerSubscription) {
    return;
  }

  const { startDate, expiryDate } = resolveProviderBillingPeriod(
    subscription.planSnapshot.billingCycle,
    providerSubscription,
  );
  subscription.startDate = subscription.startDate ?? startDate;
  subscription.currentPeriodStart = startDate;
  subscription.currentPeriodEnd = expiryDate;
  subscription.expiryDate = expiryDate;
};

const applyScheduledPlanChangeIfReady = async (
  subscription: any,
  providerSubscription: any,
) => {
  const scheduled = getScheduledPlanChange(subscription);
  if (!scheduled?.providerPlanId || !providerSubscription?.plan_id) {
    return false;
  }

  const providerHasAppliedScheduledPlan =
    providerSubscription.plan_id === scheduled.providerPlanId &&
    providerSubscription.has_scheduled_changes !== true;

  if (!providerHasAppliedScheduledPlan || !scheduled.planSnapshot) {
    const providerPayload = getProviderPayloadObject(subscription.providerPayload);
    providerPayload.scheduledUpdate = {
      ...scheduled,
      effectiveAt:
        toProviderDate(providerSubscription?.change_scheduled_at) ??
        scheduled.effectiveAt ??
        subscription.currentPeriodEnd ??
        null,
      providerSubscription,
    };
    subscription.providerPayload = providerPayload;
    return false;
  }

  if (scheduled.planId && Types.ObjectId.isValid(scheduled.planId)) {
    subscription.planId = new Types.ObjectId(scheduled.planId);
  }
  subscription.planSnapshot = scheduled.planSnapshot;

  const providerPayload = getProviderPayloadObject(subscription.providerPayload);
  delete providerPayload.scheduledUpdate;
  providerPayload.lastAppliedScheduledUpdate = {
    ...scheduled,
    appliedAt: new Date(),
    providerSubscription,
  };
  subscription.providerPayload = providerPayload;
  return true;
};

const setProviderPayloadEventSnapshot = (
  subscription: any,
  payload: any,
  subscriptionEntity: any,
  paymentEntity: any,
) => {
  const providerPayload = getProviderPayloadObject(subscription.providerPayload);
  providerPayload.webhook = payload;
  if (subscriptionEntity) {
    providerPayload.lastProviderSubscription = subscriptionEntity;
  }
  if (paymentEntity) {
    providerPayload.lastPayment = paymentEntity;
  }
  subscription.providerPayload = providerPayload;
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
      secret: ENV.RAZORPAY_SUBSCRIPTION_WEBHOOK_SECRET,
    })
  ) {
    throw new AppError("Invalid Razorpay signature", 401);
  }

  const event = input.payload?.event;
  const subscriptionEntity = input.payload?.payload?.subscription?.entity;
  const paymentEntity = input.payload?.payload?.payment?.entity;
  const subscriptionId = subscriptionEntity?.id ?? paymentEntity?.subscription_id;
  const eventId =
    input.eventId ??
    `${event ?? "unknown"}:${subscriptionId ?? "unknown"}:${paymentEntity?.id ?? buildWebhookKey(input.rawBody)}`;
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

    setProviderPayloadEventSnapshot(
      subscription,
      input.payload,
      subscriptionEntity,
      paymentEntity,
    );

    if (event === "subscription.authenticated") {
      const providerPayload = getProviderPayloadObject(subscription.providerPayload);
      providerPayload.authenticatedAt = new Date();
      subscription.providerPayload = providerPayload;
    }

    if (event === "subscription.updated") {
      await applyScheduledPlanChangeIfReady(subscription, subscriptionEntity);
      syncProviderBillingFields(subscription, subscriptionEntity);
    }

    if (event === "subscription.activated" || event === "subscription.charged") {
      if (subscription.status !== SubscriptionStatus.CANCELLED) {
        await applyScheduledPlanChangeIfReady(subscription, subscriptionEntity);
        syncProviderBillingFields(subscription, subscriptionEntity);
        subscription.kind = SubscriptionKind.PAID;
        subscription.status = SubscriptionStatus.ACTIVE;
        subscription.paymentStatus = SubscriptionPaymentStatus.CAPTURED;
        subscription.razorpayPaymentId = subscription.razorpayPaymentId ?? paymentEntity?.id;
        subscription.activatedAt = subscription.activatedAt ?? new Date();
        subscription.graceStartsAt = undefined;
        subscription.graceEndsAt = undefined;
        subscription.accessStatus = SubscriptionAccessStatus.ACTIVE;
      }
    }

    if (event === "subscription.pending") {
      syncProviderBillingFields(subscription, subscriptionEntity);
      subscription.status =
        subscription.status === SubscriptionStatus.PENDING
          ? SubscriptionStatus.PENDING
          : SubscriptionStatus.ACTIVE;
      subscription.paymentStatus = SubscriptionPaymentStatus.FAILED;
    }

    if (event === "subscription.cancelled") {
      subscription.status = SubscriptionStatus.CANCELLED;
      subscription.cancelledAt = toProviderDate(subscriptionEntity?.ended_at) ?? new Date();
      subscription.expiryDate = subscription.cancelledAt;
      subscription.currentPeriodEnd = subscription.cancelledAt;
      subscription.graceStartsAt = undefined;
      subscription.graceEndsAt = undefined;
    }

    if (event === "subscription.completed") {
      const expiryDate =
        toProviderDate(subscriptionEntity?.ended_at) ??
        toProviderDate(subscriptionEntity?.current_end) ??
        new Date();
      subscription.status = SubscriptionStatus.EXPIRED;
      subscription.expiryDate = expiryDate;
      subscription.currentPeriodEnd = expiryDate;
    }

    // Razorpay sends this when all auto-debit retry attempts have failed
    if (event === "subscription.halted") {
      syncProviderBillingFields(subscription, subscriptionEntity);
      subscription.status = SubscriptionStatus.EXPIRED;
      subscription.paymentStatus = SubscriptionPaymentStatus.FAILED;
    }

    if (event === "subscription.paused") {
      subscription.status = SubscriptionStatus.CANCELLED;
      subscription.cancelledAt = subscription.cancelledAt ?? new Date();
      subscription.expiryDate = subscription.expiryDate ?? subscription.cancelledAt;
    }

    if (event === "subscription.resumed") {
      await applyScheduledPlanChangeIfReady(subscription, subscriptionEntity);
      syncProviderBillingFields(subscription, subscriptionEntity);
      subscription.status = SubscriptionStatus.ACTIVE;
      subscription.paymentStatus = SubscriptionPaymentStatus.CAPTURED;
      subscription.cancelledAt = undefined;
      subscription.graceStartsAt = undefined;
      subscription.graceEndsAt = undefined;
    }

    if (event === "payment.failed") {
      subscription.paymentStatus = SubscriptionPaymentStatus.FAILED;
      if (subscription.status === SubscriptionStatus.PENDING) {
        subscription.status = SubscriptionStatus.FAILED;
      }
    }

    syncSubscriptionState(subscription);
    await subscription.save();

    if (
      event === "subscription.activated" ||
      event === "subscription.charged" ||
      event === "subscription.resumed"
    ) {
      await expireSupersededSubscriptions(subscription.restaurantId, undefined, {
        excludeSubscriptionId: subscription._id,
        includeActive: true,
      });
    }

    await markWebhookProcessed(eventId);

    return { duplicate: false };
  } catch (error) {
    await markWebhookFailed(eventId, error);
    throw error;
  }
};

export const processSubscriptionLifecycleJobsService = async () => {
  const now = new Date();
  // Expire abandoned PENDING checkouts older than 1 hour
  const ONE_HOUR_AGO = new Date(now.getTime() - 60 * 60 * 1000);
  await RestaurantSubscriptionModel.updateMany(
    {
      status: SubscriptionStatus.PENDING,
      createdAt: { $lt: ONE_HOUR_AGO },
    },
    {
      $set: {
        status: SubscriptionStatus.FAILED,
        accessStatus: SubscriptionAccessStatus.BLOCKED,
      },
    },
  );

  let checked = 0;
  let updated = 0;
  let reminded = 0;
  let lastId: Types.ObjectId | null = null;

  // Cursor-based pagination ensures subscriptions beyond the first batch are not starved.
  while (true) {
    const subscriptions = await RestaurantSubscriptionModel.find({
      ...(lastId ? { _id: { $gt: lastId } } : {}),
      status: {
        $in: [
          SubscriptionStatus.ACTIVE,
          SubscriptionStatus.EXPIRED,
          SubscriptionStatus.PENDING,
          SubscriptionStatus.CANCELLED,
        ],
      },
    })
      .sort({ _id: 1 })
      .limit(100);

    if (!subscriptions.length) {
      break;
    }

    checked += subscriptions.length;
    lastId = subscriptions[subscriptions.length - 1]?._id ?? null;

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

    if (subscriptions.length < 100) {
      break;
    }
  }

  return {
    checked,
    updated,
    reminded,
  };
};

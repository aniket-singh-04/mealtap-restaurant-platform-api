import { Types } from "mongoose";

export enum SubscriptionBillingCycle {
  MONTHLY = "MONTHLY",
  YEARLY = "YEARLY",
}

export enum SubscriptionKind {
  TRIAL = "TRIAL",
  PAID = "PAID",
}

export enum SubscriptionStatus {
  PENDING = "PENDING",
  ACTIVE = "ACTIVE",
  CANCELLED = "CANCELLED",
  EXPIRED = "EXPIRED",
  FAILED = "FAILED",
}

export enum SubscriptionAccessStatus {
  PENDING = "PENDING",
  ACTIVE = "ACTIVE",
  GRACE = "GRACE",
  BLOCKED = "BLOCKED",
}

export enum SubscriptionPaymentStatus {
  PENDING = "PENDING",
  CAPTURED = "CAPTURED",
  FAILED = "FAILED",
  REFUNDED = "REFUNDED",
}

export interface ISubscriptionPlan {
  code: string;
  planGroup: string;
  name: string;
  description?: string;
  billingCycle: SubscriptionBillingCycle;
  amountMinor: number;
  currency: string;
  features: string[];
  sortOrder: number;
  isActive?: boolean;
  razorpayPlanId?: string;
  metadata?: Record<string, unknown>;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface IRestaurantSubscription {
  restaurantId: Types.ObjectId;
  ownerUserId: Types.ObjectId;
  planId: Types.ObjectId;
  kind: SubscriptionKind;
  subscriptionId?: string;
  razorpayPaymentId?: string;
  razorpaySignature?: string;
  status: SubscriptionStatus;
  paymentStatus: SubscriptionPaymentStatus;
  startDate?: Date;
  expiryDate?: Date;
  currentPeriodStart?: Date;
  currentPeriodEnd?: Date;
  activatedAt?: Date;
  cancelledAt?: Date;
  trialStartsAt?: Date;
  trialEndsAt?: Date;
  graceStartsAt?: Date;
  graceEndsAt?: Date;
  lastReminderSentAt?: Date;
  lastReminderType?: string;
  accessStatus?: SubscriptionAccessStatus;
  adminOverride?: {
    mode: "NONE" | "FORCED_ACTIVE" | "FORCED_BLOCKED";
    effectiveUntil?: Date | null;
    reason?: string;
    updatedByAdminId?: Types.ObjectId | null;
    updatedAt?: Date | null;
  };
  providerPayload?: Record<string, unknown>;
  planSnapshot: {
    code: string;
    planGroup: string;
    name: string;
    billingCycle: SubscriptionBillingCycle;
    amountMinor: number;
    currency: string;
    description?: string;
  };
  createdAt?: Date;
  updatedAt?: Date;
}

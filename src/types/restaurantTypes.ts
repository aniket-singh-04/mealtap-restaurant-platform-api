import { Types } from "mongoose";

export interface IRestaurantPaymentConnectionRequirement {
  field_reference?: string;
  resolution_url?: string;
  reason_code?: string;
  status?: string;
  [key: string]: unknown;
}

export interface IRestaurant {
  name: string;
  slug?: string;
  legalName?: string;
  gstNumber?: string;
  supportEmail: string;
  supportPhone: string;
  ownerUserIds?: Types.ObjectId[];
  settings?: {
    taxRateBps?: number;
    currency?: string;
    orderCancellationWindowSec?: number;
    orderAcceptanceWindowSec?: number;
  };
  paymentConnection?: {
    provider?: "RAZORPAY_ROUTE";
    status?: "NOT_CONNECTED" | "PENDING" | "ACTIVE";
    lifecycleStatus?: "ENABLED" | "INACTIVE";
    routeAccountId?: string;
    stakeholderId?: string;
    productConfigId?: string;
    activationStatus?: string;
    onboardingLink?: string;
    chargesEnabled?: boolean;
    payoutsEnabled?: boolean;
    requirements?: IRestaurantPaymentConnectionRequirement[];
    lastSubmittedAt?: Date;
    lastSyncedAt?: Date;
    lifecycleChangedAt?: Date;
    operationLock?: {
      token?: string;
      operationType?: string;
      acquiredAt?: Date | null;
      expiresAt?: Date | null;
    } | null;
    metadata?: Record<string, unknown>;
  };
  platformReview?: {
    status?: "PENDING" | "APPROVED" | "REJECTED";
    reason?: string;
    reviewedByAdminId?: Types.ObjectId | null;
    reviewedAt?: Date | null;
  };
  platformSuspension?: {
    status?: "ACTIVE" | "SUSPENDED";
    reason?: string;
    updatedByAdminId?: Types.ObjectId | null;
    updatedAt?: Date | null;
  };
  isActive?: boolean;
  isVerified?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

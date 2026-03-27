import { Types } from "mongoose";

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
    routeAccountId?: string;
    stakeholderId?: string;
    productConfigId?: string;
    activationStatus?: string;
    onboardingLink?: string;
    chargesEnabled?: boolean;
    payoutsEnabled?: boolean;
    requirements?: string[];
    lastSubmittedAt?: Date;
    lastSyncedAt?: Date;
    metadata?: Record<string, unknown>;
  };
  isActive?: boolean;
  isVerified?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

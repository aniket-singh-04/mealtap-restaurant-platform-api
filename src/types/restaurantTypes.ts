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
  isActive?: boolean;
  isVerified?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

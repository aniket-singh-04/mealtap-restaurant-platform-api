import { Schema, model } from "mongoose";
import { IRestaurant } from "../types/restaurantTypes";

const PaymentConnectionOperationLockSchema = new Schema(
  {
    token: {
      type: String,
    },
    operationType: {
      type: String,
    },
    acquiredAt: {
      type: Date,
    },
    expiresAt: {
      type: Date,
      index: true,
    },
  },
  {
    _id: false,
    id: false,
  },
);

const PaymentConnectionSchema = new Schema(
  {
    provider: {
      type: String,
      enum: ["RAZORPAY_ROUTE"],
      default: "RAZORPAY_ROUTE",
    },
    status: {
      type: String,
      enum: ["NOT_CONNECTED", "PENDING", "ACTIVE"],
      default: "NOT_CONNECTED",
    },
    lifecycleStatus: {
      type: String,
      enum: ["ENABLED", "INACTIVE"],
      default: "ENABLED",
    },
    routeAccountId: {
      type: String,
      index: true,
      sparse: true,
    },
    stakeholderId: {
      type: String,
    },
    productConfigId: {
      type: String,
    },
    activationStatus: {
      type: String,
    },
    onboardingLink: {
      type: String,
    },
    chargesEnabled: {
      type: Boolean,
      default: false,
    },
    payoutsEnabled: {
      type: Boolean,
      default: false,
    },
    requirements: {
      type: [Schema.Types.Mixed],
      default: [],
    },
    lastSubmittedAt: {
      type: Date,
    },
    lastSyncedAt: {
      type: Date,
    },
    lifecycleChangedAt: {
      type: Date,
    },
    operationLock: {
      type: PaymentConnectionOperationLockSchema,
      default: undefined,
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
  },
  {
    _id: false,
    id: false,
  },
);

const RestaurantSchema = new Schema<IRestaurant>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    slug: {
      type: String,
      trim: true,
      unique: true,
      sparse: true,
      index: true,
    },

    legalName: {
      type: String,
      trim: true,
    },

    gstNumber: {
      type: String,
      trim: true,
    },

    supportEmail: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true,
    },

    supportPhone: {
      type: String,
      required: true,
      trim: true,
    },

    ownerUserIds: [
      {
        type: Schema.Types.ObjectId,
        ref: "User",
        index: true,
      },
    ],

    settings: {
      taxRateBps: {
        type: Number,
        default: 500,
      },
      currency: {
        type: String,
        default: "INR",
      },
      orderCancellationWindowSec: {
        type: Number,
        default: 300,
      },
      orderAcceptanceWindowSec: {
        type: Number,
        default: 1200,
      },
    },

    paymentConnection: {
      type: PaymentConnectionSchema,
      default: () => ({}),
    },

    platformReview: {
      status: {
        type: String,
        enum: ["PENDING", "APPROVED", "REJECTED"],
        default: "PENDING",
        index: true,
      },
      reason: {
        type: String,
        trim: true,
      },
      reviewedByAdminId: {
        type: Schema.Types.ObjectId,
        ref: "Admin",
        default: null,
      },
      reviewedAt: {
        type: Date,
        default: null,
      },
    },

    platformSuspension: {
      status: {
        type: String,
        enum: ["ACTIVE", "SUSPENDED"],
        default: "ACTIVE",
        index: true,
      },
      reason: {
        type: String,
        trim: true,
      },
      updatedByAdminId: {
        type: Schema.Types.ObjectId,
        ref: "Admin",
        default: null,
      },
      updatedAt: {
        type: Date,
        default: null,
      },
    },

    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },

    isVerified: {
      type: Boolean,
      default: false,
      index: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

RestaurantSchema.index({ ownerUserIds: 1, isActive: 1 });
RestaurantSchema.index({ "platformReview.status": 1, "platformSuspension.status": 1 });

/**
 * Model Export
 * Collection name will be: restaurants
 */
export const RestaurantModel = model<IRestaurant>(
  "Restaurant",
  RestaurantSchema
);

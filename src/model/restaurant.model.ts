import { Schema, model } from "mongoose";
import { IRestaurant } from "../types/restaurantTypes";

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
        type: [String],
        default: [],
      },
      lastSubmittedAt: {
        type: Date,
      },
      lastSyncedAt: {
        type: Date,
      },
      metadata: {
        type: Schema.Types.Mixed,
        default: {},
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

/**
 * Model Export
 * Collection name will be: restaurants
 */
export const RestaurantModel = model<IRestaurant>(
  "Restaurant",
  RestaurantSchema
);

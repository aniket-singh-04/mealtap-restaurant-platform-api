import { Schema, model } from "mongoose";
import {
  IRestaurantSubscription,
  SubscriptionBillingCycle,
  SubscriptionPaymentStatus,
  SubscriptionStatus,
} from "../types/subscriptionTypes";

const RestaurantSubscriptionSchema = new Schema<IRestaurantSubscription>(
  {
    restaurantId: {
      type: Schema.Types.ObjectId,
      required: true,
      ref: "Restaurant",
      index: true,
    },
    ownerUserId: {
      type: Schema.Types.ObjectId,
      required: true,
      ref: "User",
      index: true,
    },
    planId: {
      type: Schema.Types.ObjectId,
      required: true,
      ref: "SubscriptionPlan",
      index: true,
    },
    subscriptionId: {
      type: String,
      sparse: true,
      unique: true,
      index: true,
    },
    razorpayPaymentId: {
      type: String,
      index: true,
      sparse: true,
    },
    razorpaySignature: {
      type: String,
    },
    status: {
      type: String,
      enum: Object.values(SubscriptionStatus),
      required: true,
      index: true,
    },
    paymentStatus: {
      type: String,
      enum: Object.values(SubscriptionPaymentStatus),
      required: true,
      index: true,
    },
    startDate: {
      type: Date,
    },
    expiryDate: {
      type: Date,
    },
    currentPeriodStart: {
      type: Date,
    },
    currentPeriodEnd: {
      type: Date,
    },
    activatedAt: {
      type: Date,
    },
    cancelledAt: {
      type: Date,
    },
    providerPayload: {
      type: Schema.Types.Mixed,
      default: {},
    },
    planSnapshot: {
      code: { type: String, required: true },
      planGroup: { type: String, required: true },
      name: { type: String, required: true },
      billingCycle: {
        type: String,
        enum: Object.values(SubscriptionBillingCycle),
        required: true,
      },
      amountMinor: { type: Number, required: true },
      currency: { type: String, required: true },
      description: { type: String },
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

RestaurantSubscriptionSchema.index({ restaurantId: 1, createdAt: -1 });
RestaurantSubscriptionSchema.index({ restaurantId: 1, status: 1 });

export const RestaurantSubscriptionModel = model<IRestaurantSubscription>(
  "RestaurantSubscription",
  RestaurantSubscriptionSchema,
);
